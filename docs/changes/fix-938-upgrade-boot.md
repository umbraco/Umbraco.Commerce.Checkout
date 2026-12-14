# Don't sync the Zero Value continue URL before Commerce has started

Branch `v17/topic/fix-938-upgrade-boot`, cut from `support/17.x`. Source: tracker issue #938.

## Problem

A site with Checkout installed can fail to boot during an unattended upgrade, for example on
Umbraco Cloud when Commerce is upgraded. The site shows a boot failure until it is restarted,
and the Umbraco Deploy import that follows fails because the Commerce entity types were never
registered.

## Repro

1. Site on Commerce 17.2.x with Checkout 17.0.x installed into a store, so a published
   Confirmation checkout step page exists under a store root.
2. Turn on `Umbraco:CMS:Unattended:PackageMigrationsUnattended`.
3. Upgrade Commerce to a version with a pending package migration (17.3.x) and start the site.
4. Expected: the upgrade completes and the site boots. Actual: `BootFailedException` with a
   `NullReferenceException` in `EventBus.DispatchAsync`, called from
   `SyncZeroValuePaymentProviderContinueUrl`.

The project has no test project, so the repro is run on a demo site through a real unattended
upgrade.

## Cause

- CMS 17.8.3 `UnattendedUpgrader.RunPackageMigrationsAsync` calls
  `RefreshAllPublishedSnapshot()` while the runtime level is `Upgrade` or `Upgrading`. Components
  are only initialised afterwards (`UnattendedUpgradeBackgroundService`, or `CoreRuntime` on the
  synchronous path), so Commerce's `UmbracoCommerceComponent` has not yet set its service
  locator.
- `ContentOfTypeCacheRefresherNotificationHandlerBase.HandleAsync` handles the RefreshAll payload
  and calls `SyncZeroValuePaymentProviderContinueUrl.HandleContentOfTypeAsync` for the
  Confirmation step page.
- `src/Umbraco.Commerce.Checkout/Events/SyncZeroValuePaymentProviderContinueUrl.cs`
  (`DoSyncZeroValuePaymentProviderContinueUrlAsync`) calls `GetPaymentMethodAsync`, which opens a
  Commerce unit of work. That dispatches through the static `EventBus`, whose handler factory is
  still null, so it throws.
- Same cause elsewhere: `SetStoreCheckoutRelation` uses the same base class but only touches CMS
  relations and a runtime cache, no Commerce services, so it is safe. Other add-ons not checked.
- Sibling: #888 was the same startup gap in Core's session order filter.

## Approach

Guard `SyncZeroValuePaymentProviderContinueUrl.HandleContentOfTypeAsync`: return early unless
`IRuntimeState.Level == RuntimeLevel.Run`. Core uses the same check in
`RunUmbracoCommerceMigrations` and its hosted services. During an unattended upgrade the level is
`Upgrade`/`Upgrading` when the refresh-all runs, so the sync is skipped. The continue URL is
already stored from before the upgrade and is synced again on the next publish or refresh. The
handler gets `IRuntimeState` through a new public constructor. The current constructor stays,
marked `[Obsolete("Use the constructor that takes IRuntimeState. Will be removed in v21.0.0")]`,
and chains to the new one via `StaticServiceProvider`, so ApiCompat against 17.0.0 passes. DI picks
the wider constructor.

Chosen over guarding the shared base class, which would also skip `SetStoreCheckoutRelation`
(no Commerce calls) and need `[Obsolete]` proxies on three public constructors.

## Tasks

- [x] Add the runtime-level guard and the new constructor to
      `SyncZeroValuePaymentProviderContinueUrl`, keeping the old constructor as an `[Obsolete]`
      proxy. Verify with `dotnet pack -c Release` that ApiCompat raises no `CP0002`.
- [x] Run the repro on a demo site (Commerce 17.2.x + Checkout, unattended package migrations
      on, upgrade Commerce) before and after, and confirm the continue URL still syncs on the
      next publish of the Confirmation page.

## Out of scope

- A null guard in Core's `EventBus.DispatchAsync`. It changes behaviour for every caller; raised
  separately as a question.
- Porting to `support/18.x` and `main` (v19). Same code there; done with `change-backport` after
  this merges.

## Decisions

- 14-12-2026: Guard only in `SyncZeroValuePaymentProviderContinueUrl`, not the base class (user)
- 14-12-2026: No null guard in Core's `EventBus.DispatchAsync` in this change (user)

## Follow-ups

- Check other add-ons for cache-refresher or startup handlers that call Commerce services before
  `RuntimeLevel.Run`.

## Log

PR: https://github.com/umbraco/Umbraco.Commerce.Checkout/pull/82
- Task 1: `596b706`. Release build and pack pass, no CP0002. Reviewer PASS.
- Task 2: demo site (DemoStore support/17.x, CMS 17.7.2, Commerce 17.2.10, Checkout installed, a no-op test package migration, unattended package migrations on). Before: `BootFailedException`, NRE in `EventBus.DispatchAsync` from this handler. After: "Unattended upgrade completed successfully", front end 200, and publishing the Confirmation page still updates the Zero Value `continueUrl`.
- Ported by cherry-pick to `v18/topic/fix-938-upgrade-boot` and `v19/topic/fix-938-upgrade-boot`; release pack passes on both, no CP0002.
