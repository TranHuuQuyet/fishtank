// Placeholder client entrypoint for Phase 1 bootstrap (full client implemented in Spec 003).
import { render } from 'preact';

const root = document.getElementById('app');
if (root) {
  render(<main>ASCII FishTank — asciifishtank.online</main>, root);
}
