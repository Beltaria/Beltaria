import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import './styles/global.css';
import { render } from 'preact';
import { App } from './App';
import { PackSession } from '../src/pack/session';
import { createPackActions } from './pack/controller';
import { canPickDirectory, directorySource, pickDirectory, queryPermission, requestPermission } from './pack/fs-access';
import { indexedDbHandleStore } from './pack/handle-store';
import { PackProvider } from './pack/PackContext';
import { decodeImage, pauseForPaint } from './glyphs/decode';
import { GlyphProvider } from './glyphs/GlyphContext';
import { GlyphStore } from './glyphs/store';
import { OreProvider } from './ores/OreContext';
import { OreStore } from './ores/store';
import { ArmorProvider } from './armor/ArmorContext';
import { decodePixels } from './armor/decode';
import { ArmorStore } from './armor/store';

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

render(
  <PackProvider session={session} actions={actions}>
    <GlyphProvider store={glyphs}>
      <OreProvider store={ores}>
        <ArmorProvider store={armor}>
          <App />
        </ArmorProvider>
      </OreProvider>
    </GlyphProvider>
  </PackProvider>,
  root,
);
