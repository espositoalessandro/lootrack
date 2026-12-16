import { Component, inject } from "@angular/core";
import { RouterLink } from "@angular/router";
import { currencyCodes } from "../../core/models/currency";
import { selectAppSettings } from "../../state/app-settings/app-settings.selector";
import { TUI_DARK_MODE, TuiButton } from "@taiga-ui/core";
import { TranslocoPipe } from "@jsverse/transloco";
import { Store } from "@ngrx/store";
import { BUILD_INFO } from "../../core/generated/build-info";
import { updateAppSettings } from "../../state/app-settings/app-settings.actions";
import { connectSync, synchronize } from "../../state/sync/sync.actions";
import { selectSyncConnectionStatus, selectSyncError, selectSynchronizing } from "../../state/sync/sync.selector";

@Component({
  selector: "app-settings",
  imports: [RouterLink, TuiButton, TranslocoPipe],
  templateUrl: "./settings.html",
})
export class Settings {
  private readonly store = inject(Store);

  protected readonly darkMode = inject(TUI_DARK_MODE);
  protected readonly settings = this.store.selectSignal(selectAppSettings);
  protected readonly currencyCodes = currencyCodes;
  protected readonly buildInfo = BUILD_INFO;
  protected readonly syncStatus = this.store.selectSignal(selectSyncConnectionStatus);
  protected readonly synchronizing = this.store.selectSignal(selectSynchronizing);
  protected readonly syncError = this.store.selectSignal(selectSyncError);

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
