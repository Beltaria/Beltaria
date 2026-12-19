import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import './styles/global.css';
import { render } from 'preact';
import { App } from './App';

const root = document.getElementById('app');
if (!root) throw new Error('Missing #app root element in index.html');
render(<App />, root);
