import { Component, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { currencyCodes } from "../../core/models/currency";
import { selectAppSettings } from "../../state/app-settings/app-settings.selector";
import { TUI_DARK_MODE, TuiButton } from "@taiga-ui/core";
import { TranslocoPipe } from "@jsverse/transloco";
import { Store } from "@ngrx/store";
import { BUILD_INFO } from "../../core/generated/build-info";
import { updateAppSettings } from "../../state/app-settings/app-settings.actions";
import { connectSync, disconnectSync, selectSpreadsheet, synchronize } from "../../state/sync/sync.actions";
import { GooglePickerService } from "../../core/sync/google-sheets/google-picker.service";
import { GoogleSheetsService } from "../../core/sync/google-sheets/google-sheets.service";
import { selectSyncConnectionStatus, selectSyncError, selectSynchronizing } from "../../state/sync/sync.selector";

@Component({
  selector: "app-settings",
  imports: [RouterLink, TuiButton, TranslocoPipe],
  templateUrl: "./settings.html",
})
export class Settings {
  private readonly store = inject(Store);
  private readonly picker = inject(GooglePickerService);
  private readonly targetService = inject(GoogleSheetsService);

  protected readonly selectedTarget = this.targetService.selectedTarget;
  protected readonly pickerApiKey = this.picker.apiKey;
  protected readonly confirmingSelection = signal(false);
  protected readonly pickerSettingsOpen = signal(false);
  protected readonly pickerSettingsError = signal<string | null>(null);

  protected readonly darkMode = inject(TUI_DARK_MODE);
  protected readonly settings = this.store.selectSignal(selectAppSettings);
  protected readonly currencyCodes = currencyCodes;
  protected readonly buildInfo = BUILD_INFO;
  protected readonly syncStatus = this.store.selectSignal(selectSyncConnectionStatus);
  protected readonly synchronizing = this.store.selectSignal(selectSynchronizing);
  protected readonly syncError = this.store.selectSignal(selectSyncError);

  constructor() {
    void this.targetService.loadTarget().catch((error: unknown) => {
      this.pickerSettingsError.set(error instanceof Error ? error.message : "Unable to load spreadsheet");
    });
  }

  protected savePickerKey(event: Event): void {
    try {
      this.picker.setApiKey((event.target as HTMLInputElement).value);
      this.pickerSettingsError.set(null);
    } catch (error) {
      this.pickerSettingsError.set(error instanceof Error ? error.message : "Unable to save Picker API key");
    }
  }

  protected chooseSpreadsheet(): void {
    if (!this.confirmingSelection()) {
      this.confirmingSelection.set(true);
      return;
    }
    this.confirmingSelection.set(false);
    this.store.dispatch(selectSpreadsheet());
  }

  protected disconnectSynchronization(): void {
    this.store.dispatch(disconnectSync());
  }

  protected connectSynchronization(): void {
    this.store.dispatch(connectSync());
  }

  protected synchronize(): void {
    this.store.dispatch(synchronize());
  }

  protected toggleDarkMode(): void {
    const theme = this.darkMode() ? "light" : "dark";

    this.store.dispatch(
      updateAppSettings({ newSettings: { theme } }),
    );
  }

  protected setCurrency(event: Event): void {
    const currency = (event.target as HTMLSelectElement).value;
    this.store.dispatch(updateAppSettings({ newSettings: { currency } }));
  }
}
