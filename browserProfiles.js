'use strict';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// Chromium-based browsers, by app id, and their profile folder under $HOME
const BROWSER_DIRS = {
  'helium.desktop': '.config/net.imput.helium',
  'chromium.desktop': '.config/chromium',
  'google-chrome.desktop': '.config/google-chrome',
  'brave-browser.desktop': '.config/BraveSoftware/Brave-Browser',
  'org.chromium.Chromium.desktop':
    '.var/app/org.chromium.Chromium/config/chromium',
  'com.google.Chrome.desktop':
    '.var/app/com.google.Chrome/config/google-chrome',
  'com.brave.Browser.desktop':
    '.var/app/com.brave.Browser/config/BraveSoftware/Brave-Browser',
};

const readProfiles = (appId) => {
  const dir = BROWSER_DIRS[appId];
  if (!dir) return [];

  try {
    const path = GLib.build_filenamev([
      GLib.get_home_dir(),
      dir,
      'Local State',
    ]);
    const [ok, contents] = GLib.file_get_contents(path);
    if (!ok) return [];

    const profile =
      JSON.parse(new TextDecoder().decode(contents)).profile ?? {};
    const cache = profile.info_cache ?? {};
    const order = profile.profiles_order ?? Object.keys(cache);
    return order
      .filter((id) => cache[id])
      .map((id) => ({ id, name: cache[id].name || id }));
  } catch (err) {
    console.log(`d2da: cannot read profiles for ${appId}: ${err}`);
    return [];
  }
};

// strip desktop entry field codes (%U) and Flatpak file forwarding (@@u ... @@)
const baseCommandLine = (appInfo) =>
  (appInfo.get_commandline() ?? '')
    .split(/\s+/)
    .filter((arg) => arg && !/^%[a-zA-Z]$/.test(arg) && !/^@@\w*$/.test(arg))
    .join(' ');

const launchProfile = (appInfo, profileId) => {
  const cmd = `${baseCommandLine(appInfo)} --profile-directory=${GLib.shell_quote(profileId)}`;
  const workspace = global.workspace_manager.get_active_workspace();
  const ctx = global.create_app_launch_context(0, workspace);
  Gio.AppInfo.create_from_commandline(
    cmd,
    null,
    Gio.AppInfoCreateFlags.SUPPORTS_STARTUP_NOTIFICATION
  ).launch([], ctx);
};

// one "New Window · <profile>" item per browser profile, rebuilt on each popup
export const addBrowserProfiles = (menu, app) => {
  if (!menu || !app?.app_info) return;

  const profiles = readProfiles(app.get_id());
  if (!menu._d2daProfiles) {
    if (profiles.length < 2) return;
    menu._d2daProfiles = new PopupMenu.PopupMenuSection();
    const items = menu._getMenuItems();
    const anchor = items.indexOf(menu._newWindowItem);
    menu.addMenuItem(menu._d2daProfiles, anchor < 0 ? 1 : anchor + 1);
  }

  const section = menu._d2daProfiles;
  section.removeAll();
  if (profiles.length < 2) return;

  profiles.forEach((profile) => {
    section.addAction(`New Window · ${profile.name}`, () => {
      try {
        launchProfile(app.app_info, profile.id);
      } catch (err) {
        Main.notifyError(`Cannot open ${app.get_name()}`, `${err}`);
      }
    });
  });
};
