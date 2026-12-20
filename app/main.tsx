import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import './styles/global.css';
import { render } from 'preact';
import { App } from './App';
import { PackSession } from '../src/pack/session';
import { createPackActions } from './pack/controller';
import {
  canPickDirectory,
  directorySource,
  directoryTarget,
  pickDirectory,
  queryPermission,
  requestPermission,
  webLocks,
} from './pack/fs-access';
import { indexedDbHandleStore } from './pack/handle-store';
import { PackProvider } from './pack/PackContext';
import { decodeImage, pauseForPaint } from './glyphs/decode';
import { GlyphProvider } from './glyphs/GlyphContext';
import { GlyphStore } from './glyphs/store';
import { ItemProvider } from './items/ItemContext';
import { ItemStore } from './items/store';
import { MenuProvider } from './menus/MenuContext';
import { MenuStore } from './menus/store';
import { OreProvider } from './ores/OreContext';
import { OreStore } from './ores/store';
import { ArmorProvider } from './armor/ArmorContext';
import { decodePixels } from './armor/decode';
import { ArmorStore } from './armor/store';
import { download } from './shared/download';
import { copyText, encodePng, pauseForPaint as yieldToPage, readImage, readPng } from './sprites/browser';
import { SpritesProvider } from './sprites/SpritesContext';
import { SpritesStore } from './sprites/store';
import { RankProvider } from './ranks/RankContext';
import { RankFormStore } from './ranks/form-store';
import { decodeImage as decodePaletteImage, encodePng as encodePalettePng } from './palette/browser';
import { PaletteProvider } from './palette/PaletteContext';
import { PaletteStore } from './palette/store';
import { decodeSound, encodeOgg } from './sounds/browser';
import { SoundsProvider } from './sounds/SoundsContext';
import { SoundsStore } from './sounds/store';

const root = document.getElementById('app');
if (!root) throw new Error('Missing #app root element in index.html');

// The one app-level store of the opened pack, handed down by <PackProvider>.
const session = new PackSession({ status: 'restoring' });
const actions = createPackActions(session, indexedDbHandleStore(), {
  canPick: canPickDirectory(),
  pickDirectory,
  queryPermission,
  requestPermission,
  sourceOf: directorySource,
  // The write side of the same handle, under the origin-wide Web Lock; undefined (read-only) without Web Locks.
  targetOf: (handle) => directoryTarget(handle, webLocks()),
});

// The one app-level store of the icons being checked, handed down by <GlyphProvider>.
const glyphs = new GlyphStore({ decode: decodeImage, pause: pauseForPaint });
// Another folder opened, or the folder closed, from any screen: the icons of the previous one go at once.
session.subscribe((state) => { glyphs.followPack(state.status === 'open' ? state.source : null); });

// The one app-level store of the ores.yml being edited, handed down by <OreProvider>; it follows the
// opened folder the same way.
const ores = new OreStore({ decode: decodeImage, pause: pauseForPaint });
session.subscribe((state) => { ores.followPack(state.status === 'open' ? state.source : null); });

// The one app-level store of the armour set and the recolour tool, handed down by <ArmorProvider>.
const armor = new ArmorStore({ decode: decodePixels });
// Another folder opened, or the folder closed, from any screen: what came from the previous one goes at once.
session.subscribe((state) => { armor.followPack(state.status === 'open' ? state.source : null); });

// The one app-level store of the sprites screen, handed down by <SpritesProvider>. Outputs are downloads.
const sprites = new SpritesStore({
  readImage,
  readPng,
  encodePng,
  pause: yieldToPage,
  save: (bytes, name, type) => { download(typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes, name, type); },
  copy: copyText,
  random: Math.random,
});

// The one app-level store of the Items screen, handed down by <ItemProvider>; it follows the pack the same way.
const items = new ItemStore({
  decode: async (bytes) => {
    const r = await decodeImage(bytes);
    if (!r.image) throw new Error(r.unreadable?.detail ?? 'image illisible');
    const { width, height, data } = r.image;
    return { width, height, data: data instanceof Uint8ClampedArray ? data : Uint8ClampedArray.from(data) };
  },
});
session.subscribe((state) => { items.followPack(state.status === 'open' ? state.source : null); });

// The one app-level Grades form, handed down by <RankProvider>: the badge in progress survives a trip to
// another screen and the Export screen offers its files. It holds nothing read from the folder.
const ranks = new RankFormStore();

// The one app-level store of the "Palette" tab (recolour with a palette), handed down by
// <PaletteProvider>. Outputs are downloads.
const palette = new PaletteStore({
  decode: decodePaletteImage,
  encodePng: encodePalettePng,
  save: (bytes, name, type) => { download(bytes, name, type); },
});

// The one app-level store of the Menus screen, handed down by <MenuProvider>; it follows the pack the same way.
const menus = new MenuStore();
session.subscribe((state) => { menus.followPack(state.status === 'open' ? state.source : null); });
// The one app-level store of the Sons screen, handed down by <SoundsProvider>; it follows the pack the
// same way. Outputs are downloads and lines to copy.
const sounds = new SoundsStore({ decode: decodeSound, encode: encodeOgg, save: download, copy: copyText });
session.subscribe((state) => { sounds.followPack(state.status === 'open' ? state.source : null); });

render(
  <PackProvider session={session} actions={actions}>
    <GlyphProvider store={glyphs}>
      <ItemProvider store={items}>
        <RankProvider store={ranks}>
          <OreProvider store={ores}>
            <ArmorProvider store={armor}>
              <SpritesProvider store={sprites}>
                <PaletteProvider store={palette}>
                  <MenuProvider store={menus}>
                    <SoundsProvider store={sounds}>
                      <App />
                    </SoundsProvider>
                  </MenuProvider>
                </PaletteProvider>
              </SpritesProvider>
            </ArmorProvider>
          </OreProvider>
        </RankProvider>
      </ItemProvider>
    </GlyphProvider>
  </PackProvider>,
  root,
);
