// Entry point: apply appearance, ask for persistent storage, show the library.
import './ui/styles.css';
import { libraryPage } from './library/index.ts';
import { requestPersistence } from './storage/index.ts';
import { applyAppearance, loadAppearance, NavStack, watchSystemAppearance } from './ui/index.ts';

applyAppearance(loadAppearance());
watchSystemAppearance();
void requestPersistence();

const root = document.querySelector<HTMLDivElement>('#app');
if (root) {
  const nav = new NavStack(root);
  void nav.push(libraryPage(nav), false);
}
