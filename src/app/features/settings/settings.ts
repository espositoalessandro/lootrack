import { Component, inject } from "@angular/core";
import { RouterLink } from "@angular/router";
import { TUI_DARK_MODE, TuiButton } from "@taiga-ui/core";
import { TranslocoPipe } from "@jsverse/transloco";
import { Store } from "@ngrx/store";
import { BUILD_INFO } from "../../core/generated/build-info";
import { updateAppSettings } from "../../state/app-settings/app-settings.actions";
import { connectSync } from "../../state/sync/sync.actions";
import { selectSyncConnectionStatus } from "../../state/sync/sync.selector";

@Component({
  selector: "app-settings",
  imports: [RouterLink, TuiButton, TranslocoPipe],
  templateUrl: "./settings.html",
})
export class Settings {
  private readonly store = inject(Store);

  protected readonly darkMode = inject(TUI_DARK_MODE);
  protected readonly syncStatus = this.store.selectSignal(
    selectSyncConnectionStatus,
  );
  protected readonly buildInfo = BUILD_INFO;

  protected toggleDarkMode(): void {
    const theme = this.darkMode() ? "light" : "dark";

    this.store.dispatch(
      updateAppSettings({ newSettings: { theme } }),
    );
  }

  protected connectSynchronization(): void {
    this.store.dispatch(connectSync());
  }
}
