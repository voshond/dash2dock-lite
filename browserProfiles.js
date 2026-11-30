'use strict';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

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

// Chromium's stock avatars, IDR_PROFILE_AVATAR_27 to _55, saved in <root>/Avatars
// and bundled in avatars/ for browsers that never download them (Helium)
const STOCK_AVATARS = [
  'avatar_origami_cat.png',
  'avatar_origami_corgi.png',
  'avatar_origami_dragon.png',
  'avatar_origami_elephant.png',
  'avatar_origami_fox.png',
  'avatar_origami_monkey.png',
  'avatar_origami_panda.png',
  'avatar_origami_penguin.png',
  'avatar_origami_pinkbutterfly.png',
  'avatar_origami_rabbit.png',
  'avatar_origami_unicorn.png',
  'avatar_illustration_basketball.png',
  'avatar_illustration_bike.png',
  'avatar_illustration_bird.png',
  'avatar_illustration_cheese.png',
  'avatar_illustration_football.png',
  'avatar_illustration_ramen.png',
  'avatar_illustration_sunglasses.png',
  'avatar_illustration_sushi.png',
  'avatar_illustration_tamagotchi.png',
  'avatar_illustration_vinyl.png',
  'avatar_abstract_avocado.png',
  'avatar_abstract_cappuccino.png',
  'avatar_abstract_icecream.png',
  'avatar_abstract_icewater.png',
  'avatar_abstract_melon.png',
  'avatar_abstract_onigiri.png',
  'avatar_abstract_pizza.png',
  'avatar_abstract_sandwich.png',
];
const STOCK_AVATAR_START = 27;

const stockAvatarFile = (avatarIcon) => {
  const index = Number(avatarIcon?.match(/IDR_PROFILE_AVATAR_(\d+)$/)?.[1]);
  return STOCK_AVATARS[index - STOCK_AVATAR_START] ?? null;
};

// custom upload (Helium), Google picture, then the stock avatar
const findAvatar = (root, id, info, extensionPath) => {
  const stock = stockAvatarFile(info.avatar_icon);
  return (
    [
      info.is_using_custom_avatar &&
        info.custom_avatar_picture_file_name && [
          root,
          id,
          info.custom_avatar_picture_file_name,
        ],
      info.use_gaia_picture && [
        root,
        id,
        info.gaia_picture_file_name || 'Google Profile Picture.png',
      ],
      stock && [root, 'Avatars', stock],
      stock && extensionPath && [extensionPath, 'avatars', stock],
    ]
      .filter(Boolean)
      .map((parts) => GLib.build_filenamev(parts))
      .find((path) => GLib.file_test(path, GLib.FileTest.EXISTS)) ?? null
  );
};

// Local State keeps colors as signed ARGB ints
const toHexColor = (value) =>
  typeof value === 'number'
    ? `#${((value >>> 0) & 0xffffff).toString(16).padStart(6, '0')}`
    : null;

const readProfiles = (appId, extensionPath) => {
  const dir = BROWSER_DIRS[appId];
  if (!dir) return [];

  try {
    const root = GLib.build_filenamev([GLib.get_home_dir(), dir]);
    const path = GLib.build_filenamev([root, 'Local State']);
    const [ok, contents] = GLib.file_get_contents(path);
    if (!ok) return [];

    const profile =
      JSON.parse(new TextDecoder().decode(contents)).profile ?? {};
    const cache = profile.info_cache ?? {};
    const order = profile.profiles_order ?? Object.keys(cache);
    return order
      .filter((id) => cache[id])
      .map((id) => ({
        id,
        name: cache[id].name || id,
        image: findAvatar(root, id, cache[id], extensionPath),
        fill: toHexColor(cache[id].default_avatar_fill_color),
        stroke: toHexColor(cache[id].default_avatar_stroke_color),
      }));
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

// round picture, or the profile's initial in its avatar colors
const createAvatar = (profile) => {
  if (profile.image) {
    return new St.Bin({
      style_class: 'd2da-profile-avatar',
      style: `background-image: url("${profile.image}");`,
      y_align: Clutter.ActorAlign.CENTER,
    });
  }

  const colors = [
    profile.fill && `background-color: ${profile.fill};`,
    profile.stroke && `color: ${profile.stroke};`,
  ].filter(Boolean);
  return new St.Bin({
    style_class: 'd2da-profile-avatar d2da-profile-initial',
    style: colors.join(' '),
    y_align: Clutter.ActorAlign.CENTER,
    child: new St.Label({
      text: [...profile.name][0]?.toUpperCase() ?? '',
      x_align: Clutter.ActorAlign.CENTER,
      y_align: Clutter.ActorAlign.CENTER,
    }),
  });
};

// one "New Window · <profile>" item per browser profile, rebuilt on each popup
export const addBrowserProfiles = (menu, app, extensionPath) => {
  if (!menu || !app?.app_info) return;

  const profiles = readProfiles(app.get_id(), extensionPath);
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
    const item = new PopupMenu.PopupMenuItem(`New Window · ${profile.name}`);
    item.insert_child_below(createAvatar(profile), item.label);
    item.connect('activate', () => {
      try {
        launchProfile(app.app_info, profile.id);
      } catch (err) {
        Main.notifyError(`Cannot open ${app.get_name()}`, `${err}`);
      }
    });
    section.addMenuItem(item);
  });
};
