# AZ Life RP

Azerbaijan-themed open-world multiplayer roleplay game.

## Current milestone: V0.1 — Android prototype

- Engine: Godot 4
- Target: Android
- Camera: third-person
- Initial setting: Baku, Azerbaijan
- Graphics target: scalable, including low-end Android devices

## Repository layout

- `game/` — Godot project, scenes, scripts and export settings
- `.github/workflows/` — automated Android build workflow

## Build

The GitHub Actions workflow **Android APK** validates and exports the Android project. Open the Actions tab, select the workflow, and run it manually. The generated APK is published as a workflow artifact.

## Important

This is an early playable foundation, not yet an online multiplayer release. A real persistent multiplayer service, authentication database and proximity voice service will require separate server infrastructure. GitHub Actions builds the APK; it does not host the live game server.

## Development principles

- Keep Android performance in mind.
- Never commit passwords, signing keys, API tokens or private server credentials.
- Use GitHub Actions secrets for any future signing credentials.
