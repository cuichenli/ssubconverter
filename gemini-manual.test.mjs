import assert from "node:assert/strict"
import test from "node:test"
import { main as applyGeminiManual } from "./gemini-manual.mjs"

test("adds Gemini manual group, inline domain rule-provider, and priority rules", () => {
    const config = {
        "find-process-mode": "off",
        proxies: [{ name: "HK-01", type: "ss" }],
        "proxy-groups": [
            { name: "Gemini 手动", type: "select", proxies: ["OLD"] },
            { name: "Auto", type: "url-test", proxies: ["HK-01"] }
        ],
        "rule-providers": {
            google: { type: "http", behavior: "domain" }
        },
        rules: [
            "RULE-SET,gemini-manual-domains,Gemini 手动",
            "MATCH,Auto"
        ]
    }

    const result = applyGeminiManual(config)

    assert.equal(result["find-process-mode"], "strict")
    assert.equal(result.profile["store-selected"], true)
    assert.equal(result["proxy-groups"].length, 2)
    assert.equal(result["proxy-groups"][0].name, "Gemini 手动")
    assert.equal(result["proxy-groups"][0]["include-all"], true)
    assert.equal(result["proxy-groups"][0]["empty-fallback"], "REJECT")
    assert.equal(result["proxy-groups"][1].name, "Auto")

    assert.ok(result["rule-providers"].google)
    assert.equal(result["rule-providers"]["gemini-manual-domains"].type, "inline")
    assert.equal(result["rule-providers"]["gemini-manual-domains"].behavior, "domain")
    assert.ok(result["rule-providers"]["gemini-manual-domains"].payload.includes("+.gemini.google.com"))

    assert.equal(result.rules.at(-1), "MATCH,Auto")
    assert.ok(result.rules.includes("RULE-SET,google,Gemini 手动"))
    assert.ok(result.rules.includes("RULE-SET,google,REJECT"))
    assert.equal(
        result.rules.filter(r => r === "RULE-SET,gemini-manual-domains,Gemini 手动").length,
        1
    )
})

test("uses sanitized profileName in group name when provided", () => {
    const config = {
        proxies: [{ name: "US-01", type: "ss" }],
        "proxy-groups": [],
        rules: []
    }

    const result = applyGeminiManual(config, " my,sub\nname ")

    assert.equal(result["proxy-groups"][0].name, "Gemini 手动 · my sub name")
    assert.ok(result.rules.includes("RULE-SET,gemini-manual-domains,Gemini 手动 · my sub name"))
    assert.ok(!result.rules.some(r => r.startsWith("RULE-SET,google,")))
})

test("returns config unchanged when no proxies or proxy-providers exist", () => {
    const config = {
        "find-process-mode": "off",
        proxies: [],
        "proxy-groups": [],
        rules: ["MATCH,DIRECT"]
    }

    const result = applyGeminiManual(config)

    assert.strictEqual(result, config)
    assert.equal(result["find-process-mode"], "off")
    assert.deepEqual(result.rules, ["MATCH,DIRECT"])
})
