async function sign(key, msg) {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(msg));
  return new Uint8Array(sig);
}

function toHex(buf) {
  return Array.from(buf).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(str) {
  const enc = new TextEncoder();
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(str));
  return toHex(new Uint8Array(buf));
}

async function callEoApi(params) {
  const SECRET_ID  = env.EO_SECRET_ID  || "";
  const SECRET_KEY = env.EO_SECRET_KEY || "";

  const service   = "teo";
  const host      = "teo.tencentcloudapi.com";
  const action    = "ModifyAccelerationDomain";
  const version   = "2022-09-01";
  const algorithm = "TC3-HMAC-SHA256";

  const now       = Math.floor(Date.now() / 1000);
  const timestamp = String(now);
  const date      = new Date(now * 1000).toISOString().slice(0, 10);

  // 构建请求体，只包含非空字段
  const body = {
    ZoneId:     params.ZoneId,
    DomainName: params.DomainName,
  };
  if (params.OriginInfo     !== undefined) body.OriginInfo     = params.OriginInfo;
  if (params.OriginProtocol !== undefined) body.OriginProtocol = params.OriginProtocol;
  if (params.HttpOriginPort  !== undefined) body.HttpOriginPort  = params.HttpOriginPort;
  if (params.HttpsOriginPort !== undefined) body.HttpsOriginPort = params.HttpsOriginPort;
  if (params.IPv6Status      !== undefined) body.IPv6Status      = params.IPv6Status;

  const payload = JSON.stringify(body);

  const canonicalHeaders = `content-type:application/json\nhost:${host}\nx-tc-action:${action.toLowerCase()}\n`;
  const signedHeaders    = "content-type;host;x-tc-action";
  const hashedPayload    = await sha256Hex(payload);
  const canonicalRequest = `POST\n/\n\n${canonicalHeaders}\n${signedHeaders}\n${hashedPayload}`;

  const credentialScope = `${date}/${service}/tc3_request`;
  const hashedCR        = await sha256Hex(canonicalRequest);
  const stringToSign    = `${algorithm}\n${timestamp}\n${credentialScope}\n${hashedCR}`;

  const enc           = new TextEncoder();
  const secretDate    = await sign(enc.encode("TC3" + SECRET_KEY), date);
  const secretSvc     = await sign(secretDate, service);
  const secretSigning = await sign(secretSvc, "tc3_request");
  const signature     = toHex(await sign(secretSigning, stringToSign));

  const authorization = `${algorithm} Credential=${SECRET_ID}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const resp = await fetch(`https://${host}/`, {
    method: "POST",
    headers: {
      Authorization: authorization,
      "Content-Type": "application/json",
      Host: host,
      "X-TC-Action": action,
      "X-TC-Version": version,
      "X-TC-Timestamp": timestamp,
    },
    body: payload
  });

  const respText = await resp.text();
  let respJson;
  try {
    respJson = JSON.parse(respText);
  } catch(e) {
    throw new Error(`EO API 原始响应解析失败 (HTTP ${resp.status}): ${respText}`);
  }

  if (respJson.Response && respJson.Response.Error) {
    const error = respJson.Response.Error;
    const requestId = respJson.Response.RequestId;
    throw new Error(`[${error.Code}] ${error.Message} (RequestId: ${requestId})`);
  }

  return respJson;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

async function handleRequest(request) {
  const token         = request.headers.get("X-Webhook-Token");
  const expectedToken = env.WEBHOOK_TOKEN || "";

  if (!expectedToken) {
    return json({ success: false, error: "服务端未配置 WEBHOOK_TOKEN 环境变量" }, 500);
  }
  if (!token || token !== expectedToken) {
    return json({ success: false, error: "X-Webhook-Token 验证失败" }, 401);
  }

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ success: false, error: "JSON 解析失败", details: e.message }, 400);
  }

  // 支持单对象或对象数组（多个域名）
  const items = Array.isArray(body) ? body : [body];

  if (items.length === 0) {
    return json({ success: false, error: "请求体为空数组，至少需要一个域名配置" }, 400);
  }

  // 校验每个域名的参数
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const idx = `[第 ${i + 1} 项]`;

    if (!item.ZoneId) {
      return json({ success: false, error: `${idx} 缺少必填参数: ZoneId` }, 400);
    }
    if (!item.DomainName) {
      return json({ success: false, error: `${idx} 缺少必填参数: DomainName` }, 400);
    }

    const { HttpOriginPort, HttpsOriginPort, OriginProtocol, IPv6Status } = item;

    if (HttpOriginPort !== undefined && (typeof HttpOriginPort !== "number" || HttpOriginPort < 1 || HttpOriginPort > 65535)) {
      return json({ success: false, error: `${idx} HttpOriginPort 取值范围为 1-65535` }, 400);
    }
    if (HttpsOriginPort !== undefined && (typeof HttpsOriginPort !== "number" || HttpsOriginPort < 1 || HttpsOriginPort > 65535)) {
      return json({ success: false, error: `${idx} HttpsOriginPort 取值范围为 1-65535` }, 400);
    }
    if (OriginProtocol !== undefined && !["FOLLOW", "HTTP", "HTTPS"].includes(OriginProtocol)) {
      return json({ success: false, error: `${idx} OriginProtocol 取值有误，可选: FOLLOW / HTTP / HTTPS` }, 400);
    }
    if (IPv6Status !== undefined && !["follow", "on", "off"].includes(IPv6Status)) {
      return json({ success: false, error: `${idx} IPv6Status 取值有误，可选: follow / on / off` }, 400);
    }
  }

  const results = [];

  try {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const { ZoneId, DomainName, OriginInfo, OriginProtocol, HttpOriginPort, HttpsOriginPort, IPv6Status } = item;
      const result = await callEoApi({ ZoneId, DomainName, OriginInfo, OriginProtocol, HttpOriginPort, HttpsOriginPort, IPv6Status });
      results.push({
        DomainName,
        success: true,
        message: "EdgeOne 源站修改成功",
        requestId: result.Response.RequestId
      });
    }

    return json({
      success: true,
      message: `共处理 ${results.length} 个域名`,
      results
    });
  } catch (e) {
    return json({
      success: false,
      error: "EO_API_INVOCATION_FAILED",
      log: e.message,
      results
    }, 500);
  }
}

addEventListener("fetch", event => {
  event.respondWith(handleRequest(event.request));
});
