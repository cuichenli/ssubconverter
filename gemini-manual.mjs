export function main(config, profileName) {
  // Mihomo remembers a selection by group name across subscription switches.
  const subscription = (profileName || "").replace(/[,\r\n]/g, " ").trim();
  const groupName = subscription ? "Gemini 手动 · " + subscription : "Gemini 手动";
  const providerName = "gemini-manual-domains";
  const rule = "RULE-SET," + providerName + "," + groupName;
  const noFallback = "RULE-SET," + providerName + ",REJECT";
  const agyPublic = "AND,((PROCESS-NAME,agy),(NOT,((GEOIP,lan,no-resolve))),(NOT,((DOMAIN-SUFFIX,local))),(NOT,((DOMAIN,localhost))))";
  const agyRule = agyPublic + "," + groupName;
  const agyNoFallback = agyPublic + ",REJECT";
  const googleLabels = [
    "[a-z0-9-]*google[a-z0-9-]*", "goog", "gstatic", "ggpht", "gvt[0-9]+",
    "gmail", "gle", "recaptcha", "youtube[a-z0-9-]*", "youtu", "ytimg",
    "appspot", "cloudfunctions", "firebase[a-z0-9-]*",
    "doubleclick", "2mdn", "app-measurement", "blogspot", "blogger"
  ].join("|");
  const googleDomains = "DOMAIN-REGEX,(?i)(^|\\.)"
    + "((" + googleLabels + ")(\\.|$)|(run|web)\\.app$|g\\.co$)";
  const googleRules = [googleDomains];
  if (config["rule-providers"] && config["rule-providers"].google) {
    googleRules.push("RULE-SET,google");
  }
  const groups = config["proxy-groups"] || [];
  const providers = config["proxy-providers"] || {};
  const proxyNames = (config.proxies || []).map(proxy => proxy.name);
  if (!proxyNames.length && !Object.keys(providers).length) return config;
  if (config["find-process-mode"] === "off") config["find-process-mode"] = "strict";

  config["proxy-groups"] = [
    {
      name: groupName,
      type: "select",
      "include-all": true,
      "exclude-filter": "剩余流量|距离下次重置|套餐到期|请使用clash mi客户端|订阅报错|不可用请软件内更新订阅",
      "empty-fallback": "REJECT"
    },
    ...groups.filter(group => group.name !== groupName)
  ];
  config.profile = { ...(config.profile || {}), "store-selected": true };
  config["rule-providers"] = {
    ...(config["rule-providers"] || {}),
    [providerName]: {
      type: "inline",
      behavior: "domain",
      payload: [
        "+.gemini.google", "+.gemini.google.com", "+.gemini.gstatic.com",
        "+.ai.studio", "+.aistudio.google.com", "+.ai.google.dev",
        "+.makersuite.google.com", "+.bard.google.com", "+.generativeai.google",
        "+.generativelanguage.googleapis.com",
        "+.antigravity.google", "+.antigravity-unleash.goog",
        "+.antigravity.googleapis.com", "+.antigravity-pa.googleapis.com",
        "+.aicode.googleapis.com", "+.cloudcode-pa.googleapis.com",
        "+.daily-cloudcode-pa.googleapis.com", "+.cloudaicompanion.googleapis.com",
        "+.appsgenaiserver-pa.googleapis.com", "+.proactivebackend-pa.googleapis.com",
        "+.geller-pa.googleapis.com",
        "geminiweb-pa.clients.google.com", "geminiweb-pa.clients6.google.com",
        "appsgenaiserver-pa.clients.google.com", "appsgenaiserver-pa.clients6.google.com",
        "alkalicore-pa.clients6.google.com", "alkalimakersuite-pa.clients6.google.com",
        "webchannel-alkalimakersuite-pa.clients6.google.com",
        "accounts.google.com", "oauth2.googleapis.com",
        "apis.google.com", "ogs.google.com"
      ]
    }
  };
  // If the chosen node cannot carry UDP, do not fall through to another policy.
  const priorityRules = [
    agyRule, agyNoFallback,
    ...googleRules.flatMap(domainRule => [domainRule + "," + groupName, domainRule + ",REJECT"]),
    rule, noFallback
  ];
  config.rules = [
    ...priorityRules,
    ...(config.rules || []).filter(existing => !priorityRules.includes(existing))
  ];
  return config;
}
