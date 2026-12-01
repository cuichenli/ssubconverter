import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { fileURLToPath } from "node:url"
import test from "node:test"
import * as yaml from "js-yaml"

const mainPath = fileURLToPath(new URL("./main.mjs", import.meta.url))

async function createFixture(t) {
    const directory = await mkdtemp(join(tmpdir(), "ssubconverter-test-"))
    t.after(() => rm(directory, { recursive: true, force: true }))
    const source = join(directory, "release", "subconverter")
    await mkdir(join(source, "base"), { recursive: true })
    await mkdir(join(directory, "bin"))
    await writeFile(join(source, "base", "all_base.tpl"), "test template")
    await writeFile(join(source, "subconverter"), `#!${process.execPath}
const assert = require('node:assert/strict')
const fs = require('node:fs')
// Match subconverter's behavior: it reads configuration beside its executable.
process.chdir(require('node:path').dirname(process.argv[1]))
assert.deepEqual(process.argv.slice(2), ['-g', '--artifact', 'clash', '--log', 'out-clash.tmp'])
const ini = fs.readFileSync('generate.ini', 'utf8')
assert.match(ini, /url=prefetched_subscriptions\\/subscription-1.txt/)
assert.match(ini, /upload=false/)
assert.ok(!ini.includes('surfboard'))
assert.equal(fs.readFileSync('prefetched_subscriptions/subscription-1.txt', 'utf8'), 'subscription content')
fs.writeFileSync('output.yaml', JSON.stringify({
    proxies: [{ name: 'HK-01', type: 'ss' }, { name: 'invalid', type: 'hysteria' }],
    'proxy-groups': [{ name: 'Auto', type: 'select', proxies: ['HK-01', 'invalid'] }],
    rules: ['MATCH,Auto']
}))
fs.writeFileSync('out-clash.tmp', 'converted')
`, { mode: 0o755 })
    execFileSync("tar", ["-czf", join(directory, "release.tar.gz"), "-C", join(directory, "release"), "subconverter"])

    await writeFile(join(directory, "bin", "bw"), `#!${process.execPath}
const assert = require('node:assert/strict')
const fs = require('node:fs')
const args = process.argv.slice(2)
fs.appendFileSync('bw-calls.jsonl', JSON.stringify(args) + '\\n')
switch (args[0]) {
    case 'config': break
    case 'status': console.log(JSON.stringify({ status: process.env.TEST_VAULT_STATUS || 'unauthenticated' })); break
    case 'login':
        assert.equal(process.env.BW_CLIENTID, 'test-client')
        assert.equal(process.env.BW_CLIENTSECRET, 'test-secret')
        break
    case 'unlock':
        assert.deepEqual(args.slice(1), ['--passwordenv', 'MASTER_PASSWORD', '--raw'])
        assert.equal(process.env.MASTER_PASSWORD, 'test-password')
        console.log('test-session')
        break
    case 'list':
        assert.equal(process.env.BW_SESSION, 'test-session')
        if (args[1] === 'folders') console.log(JSON.stringify([{ name: '机场', id: 'folder-id' }]))
        else {
            assert.deepEqual(args.slice(1), ['items', '--folderid', 'folder-id'])
            console.log(JSON.stringify([
                { type: 1, name: 'Good', notes: ' https://subscription.test/good\\n' },
                { type: 1, name: 'Broken', notes: 'https://subscription.test/broken' },
                { type: 1, name: 'Missing notes', notes: '' },
                { type: 2, name: 'Other item', notes: 'https://subscription.test/ignored' }
            ]))
        }
        break
    case 'logout': break
    default: throw new Error('Unexpected bw command')
}
`, { mode: 0o755 })

    const preload = join(directory, "mock-fetch.mjs")
    await writeFile(preload, `
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
globalThis.fetch = async (url, options) => {
    if (url === 'https://subscription.test/good') {
        assert.equal(options.headers['User-Agent'], 'clash.meta')
        return new Response('subscription content', { status: process.env.TEST_MODE === 'download-failure' ? 503 : 200 })
    }
    if (url === 'https://subscription.test/broken') return new Response('', { status: 503 })
    if (url === 'https://github.com/asdlokj1qpi233/subconverter/releases/download/v0.9.8/subconverter_linux64.tar.gz') {
        return new Response(await readFile('release.tar.gz'))
    }
    if (url === 'https://rules.test/private.js') {
        return new Response('function main(config) { config.privateRulesApplied = true; return config }')
    }
    if (url === 'https://api.github.com/gists/test-gist') {
        assert.equal(options.method, 'PATCH')
        assert.equal(options.headers.Authorization, 'Bearer test-token')
        await writeFile('published.json', options.body)
        return new Response('{}', { status: process.env.TEST_MODE === 'upload-failure' ? 500 : 200 })
    }
    throw new Error('Unexpected request: ' + url)
}
`)

    return {
        directory,
        run(extraEnv = {}) {
            return execFileSync(process.execPath, ["--import", preload, mainPath], {
                cwd: directory,
                encoding: "utf8",
                stdio: ["ignore", "pipe", "pipe"],
                env: {
                    ...process.env,
                    PATH: `${join(directory, "bin")}${delimiter}${process.env.PATH}`,
                    VAULTWARDEN_SERVER_URL: "https://vault.test",
                    API_CLIENT_ID: "test-client",
                    API_CLIENT_SECRET: "test-secret",
                    MASTER_PASSWORD: "test-password",
                    PROCESS_SCRIPTS_URL: "https://rules.test/private.js",
                    GIST_ID: "test-gist",
                    GIST_TOKEN: "test-token",
                    SUBCONVERTER_VERSION: "",
                    BW_SESSION: "test-session",
                    GITHUB_ACTIONS: "true",
                    ...extraEnv
                }
            })
        }
    }
}

test("converts available subscriptions, applies rules in order, and publishes only Clash", async t => {
    const fixture = await createFixture(t)
    const sourceBefore = await readFile(mainPath, "utf8")
    const output = fixture.run()
    assert.match(output, /Skipping 'Missing notes'/)
    assert.match(output, /Skipping 'Broken': Request failed: HTTP 503/)
    assert.match(output, /Using 1 of 2 subscriptions/)
    assert.equal(output.match(/::group::/g).length, 6)
    assert.equal(output.match(/::endgroup::/g).length, 6)

    const payload = JSON.parse(await readFile(join(fixture.directory, "published.json"), "utf8"))
    assert.deepEqual(Object.keys(payload.files), ["clash"])
    const config = yaml.load(payload.files.clash.content)
    assert.equal(config.privateRulesApplied, true)
    assert.deepEqual(config.proxies.map(proxy => proxy.name), ["HK-01"])
    assert.deepEqual(config["proxy-groups"].find(group => group.name === "Auto").proxies, ["HK-01"])
    assert.equal(config["proxy-groups"][0].name, "Gemini 手动")
    assert.equal(config.rules.at(-1), "MATCH,Auto")
    assert.equal(await readFile(join(fixture.directory, "output.yaml"), "utf8"), payload.files.clash.content)
    assert.equal(await readFile(mainPath, "utf8"), sourceBefore)

    const calls = (await readFile(join(fixture.directory, "bw-calls.jsonl"), "utf8")).trim().split("\n").map(JSON.parse)
    assert.ok(calls.some(args => args[0] === "login"))
    assert.equal(calls.at(-1)[0], "logout")
})

test("uses an already unlocked vault without logging in or unlocking", async t => {
    const fixture = await createFixture(t)
    fixture.run({ TEST_VAULT_STATUS: "unlocked" })
    const calls = (await readFile(join(fixture.directory, "bw-calls.jsonl"), "utf8")).trim().split("\n").map(JSON.parse)
    assert.ok(!calls.some(args => ["login", "unlock"].includes(args[0])))
})

test("fails when all subscriptions fail without publishing", async t => {
    const fixture = await createFixture(t)
    assert.throws(() => fixture.run({ TEST_MODE: "download-failure" }), error => {
        assert.equal(error.status, 1)
        assert.match(error.stderr, /No subscriptions were downloaded successfully/)
        return true
    })
    await assert.rejects(readFile(join(fixture.directory, "published.json")), { code: "ENOENT" })
})

test("reports a failed Gist upload as a failed conversion", async t => {
    const fixture = await createFixture(t)
    assert.throws(() => fixture.run({ TEST_MODE: "upload-failure" }), error => {
        assert.equal(error.status, 1)
        assert.match(error.stderr, /Request failed: HTTP 500/)
        return true
    })
})
