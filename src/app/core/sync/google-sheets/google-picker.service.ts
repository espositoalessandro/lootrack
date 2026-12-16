import { Injectable, signal } from "@angular/core";
import { environment } from "../../../../environments/environment";

const PICKER_SCRIPT = "https://apis.google.com/js/api.js";
const API_KEY_STORAGE = "lootrack.googlePickerApiKey";
const SPREADSHEET_MIME = "application/vnd.google-apps.spreadsheet";

export interface PickedSpreadsheet {
  id: string;
  name: string;
}

interface PickerResponse {
  action?: string;
  docs?: { id?: string; name?: string; mimeType?: string }[];
}

interface PickerView {
  setMimeTypes(mimeTypes: string): PickerView;
}

interface Picker {
  setVisible(visible: boolean): void;
  dispose(): void;
}

interface PickerBuilder {
  addView(view: PickerView): PickerBuilder;
  setDeveloperKey(key: string): PickerBuilder;
  setAppId(id: string): PickerBuilder;
  setOAuthToken(token: string): PickerBuilder;
  setOrigin(origin: string): PickerBuilder;
  setCallback(callback: (response: PickerResponse) => void): PickerBuilder;
  build(): Picker;
}

interface PickerWindow extends Window {
  gapi?: {
    load(name: string, options: { callback: () => void; onerror: () => void; timeout: number; ontimeout: () => void }): void;
  };
  google?: {
    picker?: {
      DocsView: new (id: string) => PickerView;
      ViewId: { SPREADSHEETS: string };
      PickerBuilder: new () => PickerBuilder;
      Action: { PICKED: string; CANCEL: string; ERROR?: string };
    };
  };
}

function storedApiKey(): string {
  try {
    return localStorage.getItem(API_KEY_STORAGE) ?? "";
  } catch {
    return "";
  }
}

@Injectable({ providedIn: "root" })
export class GooglePickerService {
  private readonly key = signal(storedApiKey());
  readonly apiKey = this.key.asReadonly();
  private loading: Promise<void> | null = null;

  setApiKey(value: string): void {
    const key = value.trim();
    if (key) localStorage.setItem(API_KEY_STORAGE, key);
    else localStorage.removeItem(API_KEY_STORAGE);
    this.key.set(key);
  }

  requireApiKey(): string {
    const key = this.key();
    if (!key) throw new Error("Configure the Google Picker browser API key in Settings first");
    return key;
  }

  loadLibrary(): Promise<void> {
    const host = window as PickerWindow;
    if (host.google?.picker) return Promise.resolve();
    if (this.loading) return this.loading;

    this.loading = new Promise<void>((resolve, reject) => {
      const fail = () => reject(new Error("Google Picker could not be loaded"));
      const loadPicker = () => {
        if (!host.gapi) { fail(); return; }
        host.gapi.load("picker", { callback: resolve, onerror: fail, timeout: 10000, ontimeout: fail });
      };
      if (host.gapi) {
        loadPicker();
        return;
      }
      const script = document.createElement("script");
      script.src = PICKER_SCRIPT;
      script.async = true;
      script.addEventListener("load", loadPicker, { once: true });
      script.addEventListener("error", () => { script.remove(); fail(); }, { once: true });
      document.head.appendChild(script);
    }).catch((error: unknown) => {
      this.loading = null;
      throw error;
    });

    return this.loading;
  }

  async pickSpreadsheet(accessToken: string): Promise<PickedSpreadsheet | null> {
    const key = this.requireApiKey();
    await this.loadLibrary();
    const api = (window as PickerWindow).google?.picker;
    if (!api) throw new Error("Google Picker is unavailable");

    return new Promise((resolve, reject) => {
      let picker: Picker | undefined;
      const close = () => {
        picker?.setVisible(false);
        picker?.dispose();
      };
      const view = new api.DocsView(api.ViewId.SPREADSHEETS).setMimeTypes(SPREADSHEET_MIME);
      picker = new api.PickerBuilder()
        .addView(view)
        .setDeveloperKey(key)
        .setAppId(environment.googleSheets.projectNumber)
        .setOAuthToken(accessToken)
        .setOrigin(window.location.origin)
        .setCallback((response) => {
          if (response.action === api.Action.CANCEL) {
            close();
            resolve(null);
          } else if (response.action === api.Action.PICKED) {
            close();
            const file = response.docs?.[0];
            if (!file?.id || !file.name || file.mimeType !== SPREADSHEET_MIME) {
              reject(new Error("Select a Google Sheets spreadsheet"));
              return;
            }
            resolve({ id: file.id, name: file.name });
          } else if (response.action === "error" || (api.Action.ERROR && response.action === api.Action.ERROR)) {
            close();
            reject(new Error("Google Picker failed. Check the browser API key and Google Cloud configuration."));
          }
        })
        .build();
      picker.setVisible(true);
    });
  }
}
