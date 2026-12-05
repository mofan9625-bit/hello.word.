/**
 * Clash Verge Rev 全局扩展脚本 (Global Extension Script)
 *
 * 功能说明：
 * 1. 自动注入国内 DoH 与 Fake-IP DNS 防泄漏策略（geosite 分流解析）
 * 2. 在规则顶部拦截 UDP 443 (QUIC)，强制浏览器及客户端回落至 TCP/TLS
 * 3. 自动追加「🤖 AI 服务」与「🎬 流媒体」策略组及高频分流规则
 *
 * 使用方法：
 * 在 Clash Verge Rev -> 订阅（Profiles）-> 全局扩展脚本（Global Script）中粘贴或导入本文件，
 * 启用后重新加载当前订阅即可对所有订阅配置生效。
 */

const DOMESTIC_DOH = [
  "https://dns.alidns.com/dns-query",
  "https://doh.pub/dns-query",
];

const REMOTE_DOH = [
  "https://dns.cloudflare.com/dns-query",
  "https://dns.google/dns-query",
];

const DEFAULT_FAKE_IP_FILTER = [
  "*.lan",
  "*.local",
  "localhost.ptlogin2.qq.com",
  "+.stun.*.*",
  "+.ntp.*",
  "time.*.com",
  "time.*.gov",
  "time.*.apple.com",
  "+.msftconnecttest.com",
  "+.msftncsi.com",
];

const AI_GROUP_NAME = "🤖 AI 服务";
const STREAM_GROUP_NAME = "🎬 流媒体";

/**
 * 注入防泄漏 DNS 配置，保留并补充国内 DoH 与分流解析策略
 */
function configureDns(config) {
  const existingDns = config.dns || {};
  const existingFilter = Array.isArray(existingDns["fake-ip-filter"])
    ? existingDns["fake-ip-filter"]
    : [];

  const mergedFilter = Array.from(
    new Set([...DEFAULT_FAKE_IP_FILTER, ...existingFilter])
  );

  config.dns = {
    ...existingDns,
    enable: true,
    ipv6: false,
    "respect-rules": true,
    "enhanced-mode": "fake-ip",
    "fake-ip-range": existingDns["fake-ip-range"] || "198.18.0.1/16",
    "fake-ip-filter": mergedFilter,
    "default-nameserver": ["223.5.5.5", "119.29.29.29"],
    nameserver: [...DOMESTIC_DOH],
    "proxy-server-nameserver": [...DOMESTIC_DOH],
    "nameserver-policy": {
      ...(existingDns["nameserver-policy"] || {}),
      "geosite:cn,private": [...DOMESTIC_DOH],
      "geosite:geolocation-!cn": [...REMOTE_DOH],
    },
  };
}

/**
 * 解析当前配置可用的候选代理节点与主策略组名
 */
function resolveCandidateProxies(config) {
  const groups = Array.isArray(config["proxy-groups"])
    ? config["proxy-groups"]
    : [];
  const proxies = Array.isArray(config.proxies) ? config.proxies : [];

  const primaryGroup =
    groups.find(
      (g) =>
        g &&
        g.type === "select" &&
        /节点选择|Proxy|PROXY|Manual|手动选择/i.test(g.name)
    ) || groups.find((g) => g && g.type === "select");

  const proxyNames = proxies
    .map((p) => p && p.name)
    .filter((name) => typeof name === "string" && name.length > 0);

  const candidates = [];
  if (primaryGroup && primaryGroup.name) {
    candidates.push(primaryGroup.name);
  }
  for (const name of proxyNames) {
    if (!candidates.includes(name)) {
      candidates.push(name);
    }
  }
  if (candidates.length === 0) {
    candidates.push("DIRECT");
  }
  return candidates;
}

/**
 * 追加 AI 与流媒体策略组（若不存在则创建）
 */
function ensureCustomProxyGroups(config) {
  if (!Array.isArray(config["proxy-groups"])) {
    config["proxy-groups"] = [];
  }

  const groups = config["proxy-groups"];
  const candidates = resolveCandidateProxies(config);

  const customGroups = [
    {
      name: AI_GROUP_NAME,
      type: "select",
      proxies: [...candidates],
    },
    {
      name: STREAM_GROUP_NAME,
      type: "select",
      proxies: [...candidates],
    },
  ];

  for (const customGroup of customGroups) {
    const exists = groups.some((g) => g && g.name === customGroup.name);
    if (!exists) {
      groups.push(customGroup);
    }
  }
}

/**
 * 注入 QUIC (UDP 443) 拦截规则与 AI / 流媒体前置分流规则
 */
function prependCustomRules(config) {
  const existingRules = Array.isArray(config.rules) ? config.rules : [];

  const priorityRules = [
    // 1. 优先放行局域网私有流量
    "GEOIP,private,DIRECT,no-resolve",
    // 2. 拦截境外 QUIC (UDP 443)，避免 HTTP/3 绕过或丢包导致加载异常
    "AND,((NETWORK,UDP),(DST-PORT,443),(NOT,((GEOSITE,cn)))),REJECT",
    // 3. AI 服务分流规则
    `DOMAIN-SUFFIX,openai.com,${AI_GROUP_NAME}`,
    `DOMAIN-SUFFIX,chatgpt.com,${AI_GROUP_NAME}`,
    `DOMAIN-SUFFIX,oaistatic.com,${AI_GROUP_NAME}`,
    `DOMAIN-SUFFIX,oaiusercontent.com,${AI_GROUP_NAME}`,
    `DOMAIN-SUFFIX,anthropic.com,${AI_GROUP_NAME}`,
    `DOMAIN-SUFFIX,claude.ai,${AI_GROUP_NAME}`,
    `DOMAIN-SUFFIX,gemini.google.com,${AI_GROUP_NAME}`,
    `DOMAIN-SUFFIX,generativelanguage.googleapis.com,${AI_GROUP_NAME}`,
    // 4. 主流流媒体分流规则
    `DOMAIN-SUFFIX,netflix.com,${STREAM_GROUP_NAME}`,
    `DOMAIN-SUFFIX,nflxvideo.net,${STREAM_GROUP_NAME}`,
    `DOMAIN-SUFFIX,disneyplus.com,${STREAM_GROUP_NAME}`,
    `DOMAIN-SUFFIX,youtube.com,${STREAM_GROUP_NAME}`,
    `DOMAIN-SUFFIX,googlevideo.com,${STREAM_GROUP_NAME}`,
    `DOMAIN-SUFFIX,spotify.com,${STREAM_GROUP_NAME}`,
  ];

  const ruleSet = new Set(existingRules);
  const rulesToInsert = priorityRules.filter((rule) => !ruleSet.has(rule));

  config.rules = [...rulesToInsert, ...existingRules];
}

/**
 * Clash Verge Rev 扩展脚本主入口
 * @param {object} config 订阅解析后的完整配置对象
 * @param {string} profileName 当前生效的订阅名称
 * @returns {object} 修改后的配置对象
 */
function main(config, profileName) {
  if (!config || typeof config !== "object") {
    return config;
  }

  configureDns(config);
  ensureCustomProxyGroups(config);
  prependCustomRules(config);

  return config;
}
