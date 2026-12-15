import {
  persistSubtitlePosition,
  persistXCaptionSetting,
  runSubtitle,
} from "./subtitle.js";
import { saveEdit } from "../libs/storage.js";
import { logger } from "../libs/log.js";
import { STOKEY_SETTING } from "../config/storage.js";
import { YouTubeInitializer } from "./YouTubeCaptionProvider.js";
import { XInitializer } from "./XCaptionProvider.js";
import { injectJs } from "../injectors/index.js";

jest.mock("../libs/storage.js", () => ({
  saveEdit: jest.fn(),
}));

jest.mock("../libs/log.js", () =>
  jest.requireActual("../testUtils/scopedLogMock").withScopedLogMock(
    (() => ({
      LogLevel: {
        INFO: { value: "info" },
      },
      logger: {
        warn: jest.fn(),
        error: jest.fn(),
      },
    }))()
  )
);

jest.mock("../injectors/index.js", () => ({
  injectJs: jest.fn(),
  INJECTOR: { subtitle: "subtitle" },
}));

jest.mock("./YouTubeCaptionProvider.js", () => ({
  YouTubeInitializer: jest.fn(),
}));

jest.mock("./XCaptionProvider.js", () => ({
  XInitializer: jest.fn(),
}));

describe("persistSubtitlePosition", () => {
  let setting;
  beforeEach(() => {
    jest.clearAllMocks();
    setting = {};
    saveEdit.mockImplementation(async (_key, update) => {
      setting = update(setting);
      return { value: setting, changed: true };
    });
  });

  test("merges the ratio without replacing unrelated settings", async () => {
    setting = {
      darkMode: "dark",
      subtitleSetting: {
        apiSlug: "microsoft",
        rememberPosition: true,
      },
    };

    await persistSubtitlePosition(0.3);

    expect(setting).toEqual({
      darkMode: "dark",
      subtitleSetting: {
        apiSlug: "microsoft",
        rememberPosition: true,
        positionRatio: 0.3,
      },
    });
    expect(saveEdit).toHaveBeenCalledWith(STOKEY_SETTING, expect.any(Function));
  });

  test("does not break subtitle rendering when storage fails", async () => {
    saveEdit.mockRejectedValueOnce(new Error("storage unavailable"));

    await expect(persistSubtitlePosition(0.3)).resolves.toBeUndefined();
    expect(setting).toEqual({});
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  test("keeps complete subtitle defaults when storage is initially empty", async () => {
    await persistSubtitlePosition(0.3);

    expect(setting).toEqual(
      expect.objectContaining({
        subtitleSetting: expect.objectContaining({
          enabled: true,
          positionRatio: 0.3,
        }),
      })
    );
  });

  test("keeps the merge as a pure intent until storage supplies the latest settings", async () => {
    saveEdit.mockResolvedValueOnce({ changed: true });
    await persistSubtitlePosition(0.4);
    const update = saveEdit.mock.calls[0][1];
    const latest = Object.freeze({
      darkMode: "dark",
      subtitleSetting: Object.freeze({
        rememberPosition: true,
        positionRatio: 0.2,
      }),
    });
    expect(update(latest)).toEqual({
      darkMode: "dark",
      subtitleSetting: { rememberPosition: true, positionRatio: 0.4 },
    });
    expect(latest.subtitleSetting.positionRatio).toBe(0.2);
  });
});

describe("persistXCaptionSetting", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test("merges the X caption choices without replacing other subtitle settings", async () => {
    let stored = {
      darkMode: "dark",
      subtitleSetting: { apiSlug: "microsoft", positionRatio: 0.2 },
    };
    saveEdit.mockImplementation(async (_key, update) => {
      stored = update(stored);
      return { value: stored, changed: true };
    });
    const xCaption = {
      enabled: false,
      bilingual: true,
      fontScale: 0.85,
      hoverLookup: false,
    };

    await persistXCaptionSetting(xCaption);

    expect(stored).toEqual({
      darkMode: "dark",
      subtitleSetting: { apiSlug: "microsoft", positionRatio: 0.2, xCaption },
    });
  });

  test("a storage failure does not throw", async () => {
    saveEdit.mockRejectedValueOnce(new Error("storage unavailable"));
    await expect(persistXCaptionSetting({})).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});

describe("runSubtitle", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test.each(["disabled-api", "missing-api"])(
    // Matsby 版：选中的服务停用或不存在时，换成第一个能用的服务（原版是直接报错不启动）。
    "falls back to the first enabled service when %s is unavailable",
    (selectedSlug) => {
      const disabledApi = {
        apiSlug: "disabled-api",
        apiName: "Disabled API",
        apiType: "Microsoft",
        isDisabled: true,
      };
      const enabledApi = {
        apiSlug: "enabled-api",
        apiName: "Enabled API",
        apiType: "Microsoft",
      };

      runSubtitle({
        href: "https://www.youtube.com/watch?v=video-1",
        setting: {
          subtitleSetting: {
            enabled: true,
            apiSlug: selectedSlug,
          },
          transApis: [disabledApi, enabledApi],
        },
      });

      expect(YouTubeInitializer).toHaveBeenCalledWith(
        expect.objectContaining({
          apiSlug: "enabled-api",
          apiSetting: enabledApi,
        })
      );
      expect(logger.error).not.toHaveBeenCalled();
    }
  );

  test("starts only the selected available service with the aligned runtime slug", () => {
    const selected = { apiSlug: "selected", apiType: "Microsoft" };
    const other = { apiSlug: "other", apiType: "Google" };
    runSubtitle({
      href: "https://www.youtube.com/watch?v=video-1",
      setting: {
        subtitleSetting: { enabled: true, apiSlug: selected.apiSlug },
        transApis: [other, selected],
      },
    });
    expect(YouTubeInitializer).toHaveBeenCalledTimes(1);
    expect(YouTubeInitializer).toHaveBeenCalledWith(
      expect.objectContaining({
        apiSlug: selected.apiSlug,
        apiSetting: selected,
        transApis: [other, selected],
      })
    );
    expect(injectJs).toHaveBeenCalledTimes(1);
    expect(XInitializer).not.toHaveBeenCalled();
  });

  const api = { apiSlug: "selected", apiType: "Microsoft" };
  const xSetting = {
    subtitleSetting: { enabled: true, apiSlug: api.apiSlug },
    transApis: [api],
  };

  test.each([
    "https://x.com/NASA/status/2119441731846639971",
    "https://x.com/home",
    "https://twitter.com/NASA",
    "https://mobile.x.com/home",
  ])("starts the X provider without injecting a page script on %s", (href) => {
    runSubtitle({ href, setting: xSetting });
    expect(XInitializer).toHaveBeenCalledTimes(1);
    expect(XInitializer).toHaveBeenCalledWith(
      expect.objectContaining({ apiSlug: api.apiSlug, apiSetting: api })
    );
    expect(YouTubeInitializer).not.toHaveBeenCalled();
    expect(injectJs).not.toHaveBeenCalled();
  });

  test.each([
    "https://example.com/?from=https://x.com/home",
    "https://notx.com/home",
    "https://x.com.evil.example/home",
    "https://www.netflix.com/watch/1",
  ])("starts no provider on %s", (href) => {
    runSubtitle({ href, setting: xSetting });
    expect(XInitializer).not.toHaveBeenCalled();
    expect(YouTubeInitializer).not.toHaveBeenCalled();
  });

  test("does not start the X provider when subtitles are disabled", () => {
    runSubtitle({
      href: "https://x.com/home",
      setting: {
        ...xSetting,
        subtitleSetting: { ...xSetting.subtitleSetting, enabled: false },
      },
    });
    expect(XInitializer).not.toHaveBeenCalled();
  });
});
