import { defaultServices } from "./defaultServices";
import { DEFAULT_API_LIST } from "./api";
import { supportedApiCapabilities } from "./serviceSelection";
import { FORK_HIDDEN_TRANS_TYPES, isForkHiddenApi } from "./forkServices";

// Matsby 版：新装只给大模型 API 和本地模型（文字识别、版面分析、语音识别等），
// 不给机器翻译、浏览器内置 AI、原版赞助商服务和本地翻译模型。
test.each(["chrome", "edge", "firefox"])(
  "%s installs AI services and local models without changing templates",
  (client) => {
    const services = defaultServices(client);
    expect(services.some(isForkHiddenApi)).toBe(false);
    expect(new Set(services.map((api) => api.apiSlug)).size).toBe(
      services.length
    );
    // 大模型 API 都要自己填 Key，默认停用；本地模型和系统朗读默认启用。
    expect(
      services
        .filter((api) => !api.isDisabled)
        .map((api) => api.apiType)
        .sort()
    ).toEqual([
      "LocalAI",
      "LocalAI",
      "LocalAI",
      "LocalAI",
      "LocalAI",
      "SystemTTS",
    ]);
    const local = services.filter((api) => api.apiType === "LocalAI");
    expect(local.map((api) => [api.modelRef, api.device])).toEqual([
      ["laya-multilingual-int8", "webgpu"],
      ["whisper-small-timestamped", "webgpu"],
      ["ppocr-v6-medium", "webgpu"],
      ["paddleocr-vl-1.6-onnx-q8", "webgpu"],
      ["pp-doclayout-v3-onnx", "wasm"],
    ]);
    for (const api of local) {
      expect(api.enabledCapabilities).toEqual(supportedApiCapabilities(api));
      expect(api.enabledCapabilities).not.toContain("translate");
    }
    expect(services.map((api) => api.apiType)).toEqual(
      expect.arrayContaining(["DeepSeek", "OpenAI", "Claude", "Gemini"])
    );
    expect(services.find((api) => api.apiType === "SystemTTS")).toMatchObject({
      isDisabled: false,
      enabledCapabilities: ["speak"],
    });
    // 原版的服务类型仍全部注册着，填过 Key 的老服务照常能用。
    expect(DEFAULT_API_LIST).toHaveLength(35);
  }
);

test.each(["web", "userscript", "safari", "thunderbird"])(
  "%s keeps the original templates minus the hidden services",
  (client) => {
    expect(defaultServices(client)).toEqual(
      DEFAULT_API_LIST.filter(
        (api) => !FORK_HIDDEN_TRANS_TYPES.has(api.apiType)
      )
    );
  }
);
