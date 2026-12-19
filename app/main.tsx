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

render(
  <PackProvider session={session} actions={actions}>
    <App />
  </PackProvider>,
  root,
);
