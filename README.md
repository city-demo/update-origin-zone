# update-origin-zone

一个基于腾讯云 EdgeOne 边缘函数的 Webhook 服务，用于动态更新加速域名的源站配置。

**背景**：Lucky STUN Webhook 更新源站时不支持动态设置请求头，因此创建此边缘函数作为中间层，通过 Webhook 接收外部请求，验证身份后调用腾讯云 EdgeOne API 来修改指定加速域名的源站配置，实现源站的自动切换。

## 功能

- 接收外部 Webhook 请求（POST 方法）
- 使用自定义 Token 进行身份验证
- 调用腾讯云 EdgeOne API（ModifyAccelerationDomain）修改加速域名的源站配置
- 支持动态设置源站 IP、端口、协议等参数
- **支持同时解析并修改多个域名**（传入 JSON 数组，每项一个域名）
- 返回操作结果（成功/失败）及错误信息

## 环境变量

在部署边缘函数时，需要配置以下环境变量：

| 环境变量       | 类型   | 必填 | 描述                                                                 |
|----------------|--------|------|----------------------------------------------------------------------|
| `EO_SECRET_ID` | string | 是   | 腾讯云 API 密钥 ID（SecretId）                                        |
| `EO_SECRET_KEY`| string | 是   | 腾讯云 API 密钥 Key（SecretKey）                                      |
| `WEBHOOK_TOKEN`| string | 是   | 自定义 Token，用于验证 Webhook 请求的合法性（需在 Lucky 中配置相同值）|

## 部署

1. 在腾讯云 EdgeOne 控制台创建边缘函数。
2. 将 `update-origin-zone.js` 的代码粘贴到函数编辑器中。
3. 在环境变量中配置上述三个必需的环境变量。
4. 保存并部署边缘函数。

## 使用方法

### 请求信息

- **函数默认访问域名**：部署后 EdgeOne 会提供一个访问域名，例如 `https://your-function.edgeoneapp.com`。
- **请求方法**：POST
- **请求头**：`X-Webhook-Token: <your WEBHOOK_TOKEN>`
- **请求体**：JSON 格式，包含以下字段。支持两种形式：
  - **单个域名**：直接传一个 JSON 对象
  - **多个域名**：传一个 JSON 数组，数组中的每个元素为一个域名配置对象

| 字段名         | 类型   | 必填 | 描述                                                                 |
|----------------|--------|------|----------------------------------------------------------------------|
| `ZoneId`       | string | 是   | EdgeOne 站点 ID（可在控制台站点详情页获取）                           |
| `DomainName`   | string | 是   | 要更新的加速域名                                                     |
| `OriginInfo`   | object | 否   | 源站信息对象，包含 `OriginType` 和 `Origin` 字段，例如 `{"OriginType":"IP_DOMAIN","Origin":"1.2.3.4"}` |
| `OriginProtocol`| string| 否   | 源站协议，可选值：`FOLLOW`、`HTTP`、`HTTPS`                            |
| `HttpOriginPort`| number| 否   | HTTP 源站端口（1-65535）                                              |
| `HttpsOriginPort`| number| 否  | HTTPS 源站端口（1-65535）                                             |
| `IPv6Status`   | string | 否   | IPv6 状态，可选值：`follow`、`on`、`off`                               |

### 请求示例

假设你的边缘函数访问域名为 `https://my-function.eo-edgefunctions.com`，WEBHOOK_TOKEN 为 `my-secret-token`。

**单个域名**：

```bash
curl -X POST https://my-function.eo-edgefunctions.com \
  -H "Content-Type: application/json" \
  -H "X-Webhook-Token: my-secret-token" \
  -d '{
    "ZoneId": "zone-xxxxxxxxxx",
    "DomainName": "example.com",
    "OriginInfo": {"OriginType": "IP_DOMAIN", "Origin": "#{ip}"},
    "OriginProtocol": "HTTPS",
    "HttpsOriginPort": "#{port}",
    "IPv6Status": "follow"
  }'
```

**多个域名**（使用 JSON 数组）：

```bash
curl -X POST https://my-function.eo-edgefunctions.com \
  -H "Content-Type: application/json" \
  -H "X-Webhook-Token: my-secret-token" \
  -d '[
    {
      "ZoneId": "zone-111",
      "DomainName": "1.example.com",
      "OriginInfo": {"OriginType": "IP_DOMAIN", "Origin": "#{ip}"},
      "OriginProtocol": "HTTPS",
      "HttpsOriginPort": "#{port}",
      "IPv6Status": "off"
    },
    {
      "ZoneId": "zone-111",
      "DomainName": "2.example.com",
      "OriginInfo": {"OriginType": "IP_DOMAIN", "Origin": "#{ip}"},
      "OriginProtocol": "HTTPS",
      "HttpsOriginPort": "#{port}",
      "IPv6Status": "off"
    }
  ]'
```

**注意**：`#{ip}` 和 `#{port}` 应替换为实际的 IP 地址和端口号。在 Lucky Webhook 中，这些占位符会被自动替换为 STUN 获取的 IP 和端口。数组中每个域名配置都会独立调用 EdgeOne API 进行修改。

### 响应格式

所有响应均为 JSON 格式。

- **单个域名成功响应**（HTTP 200）：
```json
{
  "success": true,
  "message": "EdgeOne 源站修改成功",
  "requestId": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
}
```

- **多个域名成功响应**（HTTP 200）：
```json
{
  "success": true,
  "message": "共处理 2 个域名",
  "results": [
    {
      "DomainName": "1.example.com",
      "success": true,
      "message": "EdgeOne 源站修改成功",
      "requestId": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
    },
    {
      "DomainName": "2.example.com",
      "success": true,
      "message": "EdgeOne 源站修改成功",
      "requestId": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
    }
  ]
}
```

- **错误响应**（HTTP 4xx/5xx）：
```json
{
  "success": false,
  "error": "错误类型",
  "log": "错误详情（可选）"
}
```

### 错误码

| HTTP 状态码 | 错误类型                | 描述                                     |
|-------------|-------------------------|------------------------------------------|
| 400         | 缺少必填参数            | 请求体中缺少 `ZoneId` 或 `DomainName`（若为数组，会标明 `[第 N 项]`） |
| 400         | JSON 解析失败           | 请求体不是合法的 JSON                     |
| 400         | 请求体为空数组          | 传入了数组但其中没有任何域名配置           |
| 400         | 参数取值有误            | 某些可选参数的值不在允许范围内             |
| 401         | X-Webhook-Token 验证失败| Token 不匹配或未提供                      |
| 500         | 服务端未配置 WEBHOOK_TOKEN | 环境变量未配置                          |
| 500         | EO_API_INVOCATION_FAILED| 调用 EdgeOne API 失败，详见日志           |

## 在 Lucky 中配置 Webhook

1. 在 Lucky 的 STUN/TURN 配置中，启用 Webhook 更新。
2. 设置 Webhook 地址为边缘函数的访问域名（例如 `https://my-function.eo-edgefunctions.com`）。
3. 设置请求方法为 POST。
4. 添加请求头：`X-Webhook-Token: <your WEBHOOK_TOKEN>`。
5. 设置请求体为 JSON 格式，包含 `ZoneId`、`DomainName`、`OriginInfo` 等字段。在 Lucky 中，可以使用 `#{ip}` 和 `#{port}` 占位符来动态替换为 STUN 获取的 IP 和端口。

## 参考链接

- [腾讯云 API 签名方法 v3](https://cloud.tencent.com/document/product/213/30654)
- [腾讯云密钥创建](https://console.cloud.tencent.com/cam/capi)
- [修改加速域名信息 API](https://cloud.tencent.com/document/api/1552/86335)

## 许可证

本项目基于 MIT 许可证开源。