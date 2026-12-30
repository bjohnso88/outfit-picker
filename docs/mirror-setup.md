# Setting up the mirror

**Not tested on real hardware yet.** The mirror page was tested in Chrome on a Mac. The steps below for the small computer were written from documentation, so expect to adjust them.

## Try it on a normal monitor first

1. Open `https://outfitpicker.bixjohnson.com/mirror` in Chrome or Chromium on any computer. It shows a six-digit code.
2. On your phone, open the app, then Settings, then Mirror, and type the code.
3. Press F11 for full screen (Control-Command-F on a Mac).

The mirror gets its own limited token. It can only read what's on its display. To cut it off, tap Remove on the phone's Mirror page. Never type your login key on the mirror.

## Start it automatically on a Raspberry Pi

This assumes a Raspberry Pi 4 or 5 with the current Raspberry Pi OS **with desktop**.

1. In `sudo raspi-config`, under System Options, turn on automatic login to the desktop. Under Display Options, turn screen blanking off.
2. For a portrait display, open Screen Configuration from the desktop menu, rotate the screen, and apply.
3. Save this as `~/mirror.sh`:

   ```sh
   #!/bin/sh
   URL=https://outfitpicker.bixjohnson.com/mirror
   while true; do
     # After a power cut the Pi is often up before the internet is.
     until curl -sf -o /dev/null "$URL"; do sleep 3; done
     chromium --kiosk --noerrdialogs --password-store=basic "$URL"
     sleep 3 # Chromium closed or crashed, so start it again
   done
   ```

   Older versions of the system call the browser `chromium-browser`.
4. Make it run at every login:

   ```sh
   chmod +x ~/mirror.sh
   mkdir -p ~/.config/labwc
   echo "$HOME/mirror.sh &" >> ~/.config/labwc/autostart
   ```
5. Restart with `sudo reboot`, then pair it with the code. You only pair once.

A Raspberry Pi turns on by itself when power returns. On a mini PC, look in its BIOS for a setting like "Restore on AC power loss" and set it to On.

## Check it

- [ ] Unplug the Pi, plug it back in, and touch nothing. The outfit should come back by itself.
- [ ] Turn the Wi-Fi off for a minute, then on. "Reconnecting…" should appear, then go away.
- [ ] Tap Next outfit on the phone. The mirror should change within about 2 seconds.

## Good to know

- "Turn screen off" makes the page black. It doesn't cut power to the display, so the backlight may still glow a little.
- The page reloads itself around 4 am to pick up updates.
- To leave full screen with a keyboard, press Alt+F4. The script opens it again after 3 seconds, so run `pkill mirror.sh` first if you want it to stay closed.
