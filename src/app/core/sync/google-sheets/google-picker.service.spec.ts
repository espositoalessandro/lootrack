import { afterEach, describe, expect, it, vi } from "vitest";
import { GooglePickerService } from "./google-picker.service";

function mockPicker(response: unknown) {
  const view = { setMimeTypes: vi.fn().mockReturnThis() };
  const picker = {
    setVisible: vi.fn((visible: boolean) => {
      if (visible) callback(response);
    }),
    dispose: vi.fn(),
  };
  let callback: (response: unknown) => void = () => undefined;
  const builder = {
    addView: vi.fn().mockReturnThis(),
    setDeveloperKey: vi.fn().mockReturnThis(),
    setAppId: vi.fn().mockReturnThis(),
    setOAuthToken: vi.fn().mockReturnThis(),
    setOrigin: vi.fn().mockReturnThis(),
    setCallback: vi.fn((handler: typeof callback) => {
      callback = handler;
      return builder;
    }),
    build: vi.fn(() => picker),
  };
  vi.stubGlobal("google", { picker: {
    DocsView: class { constructor() { return view; } },
    ViewId: { SPREADSHEETS: "spreadsheets" },
    PickerBuilder: class { constructor() { return builder; } },
    Action: { PICKED: "picked", CANCEL: "cancel", ERROR: "error" },
  } });
  return { builder, view, picker };
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem("lootrack.googlePickerApiKey");
});

describe("Google Picker", () => {
  it("requires a configured key and persists it locally", () => {
    const service = new GooglePickerService();
    expect(() => service.requireApiKey()).toThrow("API key");
    service.setApiKey(" browser-key ");
    expect(new GooglePickerService().apiKey()).toBe("browser-key");
  });

  it("uses the project, OAuth token and spreadsheet MIME filter", async () => {
    const { builder, view, picker } = mockPicker({
      action: "picked",
      docs: [{ id: "spreadsheet", name: "LT-TEST", mimeType: "application/vnd.google-apps.spreadsheet" }],
    });
    const service = new GooglePickerService();
    service.setApiKey("browser-key");
    expect(await service.pickSpreadsheet("access-token")).toEqual({ id: "spreadsheet", name: "LT-TEST" });
    expect(builder.setDeveloperKey).toHaveBeenCalledWith("browser-key");
    expect(builder.setAppId).toHaveBeenCalledWith("301925252646");
    expect(builder.setOAuthToken).toHaveBeenCalledWith("access-token");
    expect(builder.setOrigin).toHaveBeenCalledWith(window.location.origin);
    expect(view.setMimeTypes).toHaveBeenCalledWith("application/vnd.google-apps.spreadsheet");
    expect(picker.dispose).toHaveBeenCalled();
  });

  it("treats cancellation as a no-op", async () => {
    mockPicker({ action: "cancel" });
    const service = new GooglePickerService();
    service.setApiKey("browser-key");
    expect(await service.pickSpreadsheet("access-token")).toBeNull();
  });

  it("rejects a non-spreadsheet result", async () => {
    mockPicker({ action: "picked", docs: [{ id: "doc", name: "Doc", mimeType: "application/vnd.google-apps.document" }] });
    const service = new GooglePickerService();
    service.setApiKey("browser-key");
    await expect(service.pickSpreadsheet("access-token")).rejects.toThrow("Select a Google Sheets spreadsheet");
  });
});
