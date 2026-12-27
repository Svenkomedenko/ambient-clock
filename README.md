# Ambient Clock

A fullscreen wallpaper slideshow with a liquid glass clock, quiet bossa nova and a Pomodoro timer for Samsung TVs. You can send your own music and pictures to it from a phone. It runs as an app module inside [TizenBrew](https://github.com/reisxd/TizenBrew), and starts on a different picture every time you open it.

## Install on the TV

1. Put this folder in a **public** GitHub repository named `ambient-clock`. TizenBrew loads modules through the jsDelivr CDN, which cannot read private repositories.
2. On the TV, open TizenBrew, go to the **Module Manager** and choose to add a **GitHub** module.
3. Enter `<your-github-username>/ambient-clock@main`. With `@main`, new versions arrive sooner than without it.
4. Go back to the TizenBrew home screen and open **Ambient Clock**.

The TV needs an internet connection: TizenBrew streams the app and its pictures from jsDelivr rather than storing them on the TV.

## Remote control

| Key | On the wallpaper | In an open panel |
| --- | --- | --- |
| Red | Open the Pomodoro timer | Open or close the Pomodoro timer |
| Green | Open Settings | Open or close Settings |
| Yellow | Add your own music and pictures | Open or close that panel |
| Left / Right | Previous / next picture | Change the value |
| Up / Down | Previous / next song | Move between settings |
| Enter | Show the key hints | Switch on or off, or move the clock on the 3 x 3 map |
| Back | Press twice to exit | Close the panel |

Changes apply immediately and are kept on the TV.

## Pomodoro timer

Press **Red**, set what you want to do and for how long, do the same for the break, then choose **Start**. The time left appears on the wallpaper next to the clock.

- **Names:** press Enter on a name to type your own with the TV keyboard, or use Left and Right to pick a suggestion. Your last five names are remembered.
- **Rounds:** one round is a focus period and a break. The next one starts by itself, with a short chime you can turn off.
- **While it runs:** press Red to pause, skip or stop. A changed time applies from the next period.
- If you leave the app, the timer keeps counting and is still there when you return, unless the current period ended in the meantime.

## Your own music and pictures

Press **Yellow** and scan the code with a phone on the same Wi-Fi. The page that opens can:

- **send pictures and music** from the phone to the TV. Pictures are cropped to the shape of the screen and made smaller first.
- **add from a website:** the address of a song, a radio stream or a picture, or of a page that links to them. You can also type an address on the TV. YouTube, Spotify and similar services do not allow this.
- **remove** what you added.

To open the page without the code next time, keep it as an icon on the phone. On an iPhone tap **Share**, then **Add to Home Screen**. On Android open the browser menu, then **Add to Home screen**. Then open the app on the TV and tap the icon. If the icon stops working, your router has given the TV a new address: scan the code again and replace the icon. Reserving the TV's address in the router prevents that.

Once you have added something, the app uses only your own music or pictures. Under **Use** you can mix them with the built-in ones or go back to those. On the wallpaper, **Up** and **Down** change the song.

Everything stays on the TV, and nothing goes through a server on the internet. The limits are 60 MB per song, 15 MB per picture and 400 MB in all. The page only works while the app is open on the TV; until then it waits. Its address holds a random code, but the connection is not encrypted, so use it on a network you trust.

If the panel says that this part has not started, turn the TV off and on again: TizenBrew starts it together with the app.

## Add pictures to your copy of the app

1. Copy `.jpg` or `.png` files into `app/images/`. Any file name works. Delete the three samples if you like.
2. Commit and push. A GitHub Action rewrites the picture list, `app/images.js`, and asks jsDelivr to refresh. You can also upload pictures on the GitHub website.

To update the list yourself, run `npm run manifest` (needs Node.js, installs nothing). If the Action cannot push, allow it under **Settings > Actions > General > Workflow permissions > Read and write**.

Recommended: 1920 x 1080 JPG, under 1 MB each. Larger pictures use a lot of TV memory and do not look sharper, because TV web apps draw at 1080p. jsDelivr refuses files over 20 MB and GitHub packages over 50 MB.

**New pictures not showing?** jsDelivr caches files, for hours on a branch and for days if the repository has version tags. The Action clears that cache; give it a few minutes, then restart TizenBrew. To clear it by hand, open these addresses in a browser:

```
https://purge.jsdelivr.net/gh/<your-github-username>/ambient-clock/app/images.js
https://purge.jsdelivr.net/gh/<your-github-username>/ambient-clock/package.json
```

Purge a picture's own address too if you replaced it under the same name.

## Music

Three original bossa nova pieces, about seven minutes in all, play one after another, starting from a random one. Turn them off or change the volume in Settings, under **Music**.

To build your own into the app, put `.mp3` files in `app/music/` and push, as with pictures. The repository is public, so only add music you are allowed to share.

## What it cannot do

- **It is not the TV's Ambient Mode or standby screen.** Modules cannot reach those. This is an ordinary app that stays on screen while it is open.
- **Keeping the screen on depends on the TV.** Apps need the `http://tizen.org/privilege/power` privilege to use `tizen.power.request('SCREEN', 'SCREEN_NORMAL')`, and TizenBrew 2.0.5 does not declare it. The app still tries that call, then turns off the TV's screensaver with `webapis.appcommon.setScreenSaver`, which needs no privilege. It turns the screensaver back on when you leave. The bottom of the Settings screen shows which method worked on your TV.
- **The TV's own power timers still apply.** Turn off Auto Power Off, Sleep Timer and similar energy-saving options in the TV menu if the TV switches itself off.
- **A clock that is always on can mark OLED panels.** Burn-in protection moves it by a few pixels every two minutes. That lowers the risk but does not remove it.

## Try it on a computer

```
npm start
```

Open http://127.0.0.1:8080/app/index.html. Use the arrow keys and Enter; `R` stands in for Red, `G` for Green, `Y` for Yellow and `Esc` for Back.

## For developers

- Everything in `app/` is plain ES5 and CSS that works in Chromium 47 (Tizen 3.0). There is no build step.
- `backdrop-filter` needs Chromium 76, so `app/glass.js` computes the glass itself: it bends a small, blurred copy of the wallpaper on a canvas, once per picture.
- `service.js` receives the files from the phone. TizenBrew runs it on the TV with Node.js, which is version 4.4 on Tizen 3.0, so it is ES5 and uses no packages. It listens on port 8977. A new version of it starts when the TV restarts.
- `tools/` runs on your computer with Node.js and is never loaded by the TV.
- All TizenBrew app modules share one origin, so saved settings use the `ambientClock.` prefix.

The music was composed for this app and played with samples from the MuseScore General sound font (MIT license).

The QR code is drawn with [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase (MIT license).

The Figtree font is bundled under the SIL Open Font License (`app/fonts/LICENSE-Figtree.txt`).
