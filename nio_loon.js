/*
 * 蔚来签到与惊喜商城 - Loon 适配版
 * 原作者：TG@ZenMoFiShi
 */

const NIO_NAME = "蔚来签到与惊喜商城";
const NIO_AUTH = "nio_authorization";
const NIO_UA = "nio_user_agent";
const NIO_BASE = "https://gateway-front-external.nio.com/moat/2001244";

// Loon 存储与通知适配
function getStore(key) {
  return $persistentStore.read(key) || "";
}

function setStore(key, val) {
  return $persistentStore.write(String(val ?? ""), key);
}

function notify(title, subtitle, body) {
  $notification.post(title, subtitle || "", body || "");
}

function nioHeader(headers, name) {
  const key = Object.keys(headers || {}).find(k => k.toLowerCase() === name.toLowerCase());
  return key ? headers[key] : "";
}

function nioJson(text) {
  try {
    return JSON.parse(text || "{}");
  } catch (_) {
    return {};
  }
}

function nioDate() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
}

function nioOk(json) {
  return json && (json.result_code === "success" || json.resultCode === "0000");
}

function nioError(json, status) {
  const code = String(json.result_code || json.resultCode || status || "unknown");
  if (/unauthor|invalid.*token|auth.*fail|login/i.test(code) || status === 401 || status === 403) {
    return "登录凭据已失效，请重新打开蔚来福利中心";
  }
  return json.message || json.resultDesc || json.resultMsg || code;
}

// 将 $httpClient 封装为 Promise
function nioFetch(path, method, body, auth, ua, form) {
  const headers = {
    Accept: "application/json, text/plain, */*",
    Authorization: auth,
    "User-Agent": ua,
    "Accept-Language": "zh-CN,zh-Hans;q=0.9",
    Origin: "null"
  };
  let payload;
  if (body !== undefined) {
    if (form) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      payload = Object.keys(body)
        .map(k => encodeURIComponent(k) + "=" + encodeURIComponent(body[k]))
        .join("&");
    } else {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
  }

  const url = NIO_BASE + path;
  const upperMethod = (method || "GET").toUpperCase();

  return new Promise((resolve, reject) => {
    const req = { url, headers };
    if (payload !== undefined) req.body = payload;

    const handler = (error, response, data) => {
      if (error) {
        reject(new Error("网络请求异常：" + error));
        return;
      }
      const status = response ? (response.status || response.statusCode || 0) : 0;
      const text = typeof data === "string" ? data : JSON.stringify(data || {});
      const json = nioJson(text);
      console.log(`${NIO_NAME} ${path.split("?")[0]} HTTP ${status}`);
      if (status < 200 || status >= 300) {
        reject(new Error(nioError(json, status)));
        return;
      }
      resolve(json);
    };

    if (upperMethod === "POST") {
      $httpClient.post(req, handler);
    } else {
      $httpClient.get(req, handler);
    }
  });
}

// 捕获请求头凭据
if (typeof $request !== "undefined" && $request) {
  try {
    const auth = nioHeader($request.headers, "Authorization");
    const ua = nioHeader($request.headers, "User-Agent");
    if (auth) {
      const changed = getStore(NIO_AUTH) !== auth;
      setStore(NIO_AUTH, auth);
      if (ua) setStore(NIO_UA, ua);
      if (changed) {
        notify(NIO_NAME, "凭据获取成功", "已保存 Authorization，可执行自动任务");
      }
    }
  } catch (e) {
    console.log(`${NIO_NAME} 凭据保存失败：${e.message || e}`);
  }
  $done({});
} else {
  // 执行签到与浏览任务
  (async () => {
    const auth = getStore(NIO_AUTH);
    const ua = getStore(NIO_UA) || "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 NIOAppCN/6.11.1";
    if (!auth) {
      notify(NIO_NAME, "缺少登录凭据", "请打开蔚来 App 福利中心，等待凭据获取通知");
      return;
    }

    const config = await nioFetch("/n/c/csd-config/config?key=nio-community-h5.nio-community-h5.new-checkin-activity&biz_code=nio-h5-cn", "GET", undefined, auth, ua);
    if (!nioOk(config)) throw new Error(nioError(config));
    const configData = typeof config.data === "string" ? nioJson(config.data) : (config.data || {});
    const mocId = configData.common && configData.common.moc_id;
    if (!mocId) throw new Error("未获取到签到活动 ID");

    const sign = await nioFetch("/n/c/award/v2/checkin", "POST", { event: "checkin" }, auth, ua);
    if (!nioOk(sign)) throw new Error("每日签到失败：" + nioError(sign));
    const signData = sign.data || {};
    const lines = ["每日签到：" + (signData.checked_in ? "成功" : "已签到")];
    if (signData.continuous_checkin_days !== undefined) {
      lines.push(`连续签到 ${signData.continuous_checkin_days} 天，累计 ${signData.accumulate_days || 0} 天`);
    }

    const recommend = await nioFetch("/n/a/csd-page/recommendation/detail/area", "POST", {
      area_code: "common_surprise_mall_recommend",
      num: 4,
      public_features: {}
    }, auth, ua);
    if (!nioOk(recommend)) throw new Error("惊喜商城商品获取失败：" + nioError(recommend));
    const feeds = recommend.data && Array.isArray(recommend.data.feed_list) ? recommend.data.feed_list : [];
    const product = feeds.map(x => x.feed_detail || {}).find(x => x.spu_code);
    if (!product) throw new Error("惊喜商城暂未返回可浏览商品");

    const now = Math.floor(Date.now() / 1000);
    const view = await nioFetch("/c/award_cn/checkin", "POST", {
      event: "life_view",
      report_time: String(now),
      resource_id: String(product.spu_code)
    }, auth, ua, true);
    if (!nioOk(view) || !view.data || view.data.checked_in !== true) {
      throw new Error("商城浏览任务失败：" + nioError(view));
    }
    const stats = view.data.stats || {};
    lines.push(`惊喜商城：浏览成功（${product.product_name || product.spu_code}）`);
    if (stats.continuous_days !== undefined) {
      lines.push(`商城任务：连续 ${stats.continuous_days} 天，累计 ${stats.accumulate_days || 0} 天`);
    }

    try {
      await nioFetch("/n/a/gameplay/v1/moc/checkin_activity/card/ack", "POST", { date_str: nioDate() }, auth, ua);
    } catch (e) {
      console.log(`${NIO_NAME} 日签卡确认跳过：${e.message || e}`);
    }

    notify(NIO_NAME, "任务完成", lines.join("\n"));
  })()
    .catch(e => {
      console.log(`${NIO_NAME} 执行失败：${e.message || e}`);
      notify(NIO_NAME, "执行失败", String(e.message || e));
    })
    .finally(() => {
      $done();
    });
}