import { execFile } from "node:child_process"
import { cp, mkdir, readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { promisify } from "node:util"
import * as yaml from "js-yaml"
import { cleanInvalidHysteriaProxies } from "./cleanup.mjs"
import { main as applyGeminiManual } from "./gemini-manual.mjs"

const settings = {
    vaultServer: process.env.VAULTWARDEN_SERVER_URL,
    folderName: "机场",
    converterVersion: process.env.SUBCONVERTER_VERSION || "0.9.8",
    converterDirectory: "subconverter_release",
    subscriptionDirectory: "prefetched_subscriptions",
    privateScriptUrl: process.env.PROCESS_SCRIPTS_URL,
    gistId: process.env.GIST_ID,
    gistToken: process.env.GIST_TOKEN
}

const execFileAsync = promisify(execFile)

async function run(command, args, env = process.env) {
    const { stdout } = await execFileAsync(command, args, { env, maxBuffer: 10 * 1024 * 1024 })
    return stdout.trim()
}

async function fetchResponse(url, options) {
    const response = await fetch(url, options)
    if (!response.ok) {
        throw new Error(`Request failed: HTTP ${response.status}`)
    }
    return response
}

async function step(name, action) {
    console.log(process.env.GITHUB_ACTIONS ? `::group::${name}` : name)
    try {
        return await action()
    } finally {
        if (process.env.GITHUB_ACTIONS) console.log("::endgroup::")
    }
}

function checkEnvironment() {
    for (const name of [
        "VAULTWARDEN_SERVER_URL", "API_CLIENT_ID", "API_CLIENT_SECRET",
        "MASTER_PASSWORD", "PROCESS_SCRIPTS_URL", "GIST_ID", "GIST_TOKEN"
    ]) {
        if (!process.env[name]) throw new Error(`Missing environment variable: ${name}`)
    }
}

async function readVaultSubscriptions() {
    const env = {
        ...process.env,
        BW_CLIENTID: process.env.API_CLIENT_ID,
        BW_CLIENTSECRET: process.env.API_CLIENT_SECRET
    }
    await run("bw", ["config", "server", settings.vaultServer], env)
    const { status } = JSON.parse(await run("bw", ["status"], env))
    if (status === "unauthenticated") {
        await run("bw", ["login", "--apikey"], env)
    }

    try {
        if (status !== "unlocked") {
            env.BW_SESSION = await run("bw", ["unlock", "--passwordenv", "MASTER_PASSWORD", "--raw"], env)
        }
        const folders = JSON.parse(await run("bw", ["list", "folders"], env))
        const folder = folders.find(folder => folder.name === settings.folderName)
        if (!folder) throw new Error(`Vault folder '${settings.folderName}' was not found`)

        const items = JSON.parse(await run("bw", ["list", "items", "--folderid", folder.id], env))
        const subscriptions = []
        for (const item of items.filter(item => item.type === 1)) {
            const name = item.name || "<unnamed item>"
            const url = item.notes?.trim()
            if (url) subscriptions.push({ name, url })
            else console.log(`Skipping '${name}': no subscription URL in its notes`)
        }
        console.log(`Found ${subscriptions.length} subscriptions in '${settings.folderName}'`)
        return subscriptions
    } finally {
        await run("bw", ["logout"], env)
    }
}

async function downloadSubscriptions(subscriptions) {
    await mkdir(settings.subscriptionDirectory, { recursive: true })
    const files = []
    for (const [index, { name, url }] of subscriptions.entries()) {
        try {
            const response = await fetchResponse(url, { headers: { "User-Agent": "clash.meta" } })
            const content = await response.text()
            if (!content.trim()) throw new Error("Empty subscription")
            const file = `${settings.subscriptionDirectory}/subscription-${index + 1}.txt`
            await writeFile(file, content)
            files.push(file)
            console.log(`Downloaded '${name}'`)
        } catch (error) {
            console.log(`Skipping '${name}': ${error.message}`)
        }
    }
    if (!files.length) throw new Error("No subscriptions were downloaded successfully")
    console.log(`Using ${files.length} of ${subscriptions.length} subscriptions`)
    return files
}

async function prepareSubconverter() {
    const url = `https://github.com/asdlokj1qpi233/subconverter/releases/download/v${settings.converterVersion}/subconverter_linux64.tar.gz`
    const response = await fetchResponse(url)
    await writeFile("subconverter_release.tar.gz", Buffer.from(await response.arrayBuffer()))
    await mkdir(settings.converterDirectory, { recursive: true })
    await run("tar", ["-xzf", "subconverter_release.tar.gz", "--strip-components=1", "-C", settings.converterDirectory])
    await cp(`${settings.converterDirectory}/subconverter`, "subconverter")
    await cp(`${settings.converterDirectory}/base`, "base", { recursive: true })
    console.log(`Prepared subconverter ${settings.converterVersion}`)
}

async function generateClashConfig(files) {
    await writeFile("generate.ini", [
        "[clash]",
        "path=output.yaml",
        "target=clash",
        `url=${files.join("|")}`,
        "upload=false",
        "udp=true",
        ""
    ].join("\n"))
    await run(resolve("subconverter"), ["-g", "--artifact", "clash", "--log", "out-clash.tmp"])
    console.log("Generated output.yaml; converter details are in out-clash.tmp")
}

async function processClashConfig() {
    const response = await fetchResponse(settings.privateScriptUrl)
    const scriptPath = `${settings.subscriptionDirectory}/private-rules.mjs`
    // The existing private script defines main(config); expose it as a module.
    await writeFile(scriptPath, `${await response.text()}\nexport { main as applyPrivateRules }\n`)
    const { applyPrivateRules } = await import(pathToFileURL(resolve(scriptPath)).href)

    const config = yaml.load(await readFile("output.yaml", "utf8"))
    const processed = await applyPrivateRules(config)
    const cleaned = cleanInvalidHysteriaProxies(processed)
    const removedCount = (processed.proxies?.length || 0) - (cleaned.proxies?.length || 0)
    console.log(`Applied private rules and removed ${removedCount} invalid Hysteria proxies`)

    const content = yaml.dump(applyGeminiManual(cleaned))
    await writeFile("output.yaml", content)
    console.log("Applied Gemini rules and saved the final output.yaml")
    return content
}

async function publishClashConfig(content) {
    await fetchResponse(`https://api.github.com/gists/${settings.gistId}`, {
        method: "PATCH",
        headers: {
            Authorization: `Bearer ${settings.gistToken}`,
            Accept: "application/vnd.github+json",
            "Content-Type": "application/json",
            "X-GitHub-Api-Version": "2022-11-28"
        },
        body: JSON.stringify({ files: { clash: { content } } })
    })
    console.log("Updated the Gist's clash file")
}

async function main() {
    checkEnvironment()
    const subscriptions = await step("Read subscriptions from Vaultwarden", readVaultSubscriptions)
    const files = await step("Download subscriptions", () => downloadSubscriptions(subscriptions))
    await step("Prepare subconverter", prepareSubconverter)
    await step("Generate Clash configuration", () => generateClashConfig(files))
    const content = await step("Apply Clash rules", processClashConfig)
    await step("Publish Clash configuration", () => publishClashConfig(content))
}

try {
    await main()
} catch (error) {
    console.error(error.message)
    process.exitCode = 1
}
