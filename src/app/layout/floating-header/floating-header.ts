import { Location } from "@angular/common";
import { Component, inject, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import {
  ActivatedRouteSnapshot,
  NavigationEnd,
  PRIMARY_OUTLET,
  Router,
  RouterLink,
} from "@angular/router";
import { filter } from "rxjs";
import {
  TUI_LIQUID_GLASS,
  TuiButton,
  TuiTitle,
} from "@taiga-ui/core";
import { TuiAppBar } from "@taiga-ui/layout";
import { TuiPlatform } from "@taiga-ui/cdk";
import { TranslocoPipe } from "@jsverse/transloco";
import { Store } from "@ngrx/store";
import {
  selectHasConflicts,
  selectPendingEntityCount,
} from "../../state/sync/sync.selector";
import { TuiBadgeNotification } from "@taiga-ui/kit";

interface HeaderConfig {
  readonly title: string;
  readonly leading?: "back";
  readonly addTransaction?: boolean;
}

const DEFAULT_HEADER: HeaderConfig = {
  title: "Lootrack",
};

@Component({
  selector: "app-floating-header",
  imports: [
    TuiButton,
    TuiAppBar,
    TuiPlatform,
    TuiTitle,
    RouterLink,
    TranslocoPipe,
    TuiBadgeNotification,
  ],
  providers: [{ provide: TUI_LIQUID_GLASS, useValue: true }],
  templateUrl: "./floating-header.html",
  styleUrl: "./floating-header.scss",
})
export class FloatingHeader {
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly store = inject(Store);

  protected readonly header = signal<HeaderConfig>(DEFAULT_HEADER);
  protected readonly pendingCount = this.store.selectSignal(
    selectPendingEntityCount,
  );
  protected readonly hasConflicts = this.store.selectSignal(selectHasConflicts);

  constructor() {
    this.updateHeader();

    this.router.events
      .pipe(
        filter(
          (event): event is NavigationEnd => event instanceof NavigationEnd,
        ),
        takeUntilDestroyed(),
      )
      .subscribe(() => {
        this.updateHeader();
      });
  }

  protected goBack(): void {
    const previousNavigation =
      this.router.lastSuccessfulNavigation()?.previousNavigation;

    if (previousNavigation) {
      this.location.back();
      return;
    }

    void this.router.navigateByUrl("/settings");
  }

  private updateHeader(): void {
    const route = this.getPrimaryLeaf(this.router.routerState.snapshot.root);

    const config = route.data["header"] as HeaderConfig | undefined;

    this.header.set(config ?? DEFAULT_HEADER);
  }

  private getPrimaryLeaf(
    route: ActivatedRouteSnapshot,
  ): ActivatedRouteSnapshot {
    const primaryChild = route.children.find(
      (child) => child.outlet === PRIMARY_OUTLET,
    );

    return primaryChild ? this.getPrimaryLeaf(primaryChild) : route;
  }
}
