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

render(
  <PackProvider session={session} actions={actions}>
    <GlyphProvider store={glyphs}>
      <App />
    </GlyphProvider>
  </PackProvider>,
  root,
);
