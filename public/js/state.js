// App state shared between views. The server is the source of truth for saved work;
// only the unsaved draft is kept in this browser.
export const state = { user: null, config: null, draft: load() };
function load() { try { return JSON.parse(localStorage.getItem('sg_draft')) || blank(); } catch { return blank(); } }
export function blank() { return { id: null, rev: null, owner: null, name: '', idea: '', spec: null, pine: '' }; }
export function setDraft(patch) {
  Object.assign(state.draft, patch, { owner: state.user?.email ?? null });
  try { localStorage.setItem('sg_draft', JSON.stringify(state.draft)); } catch { /* storage unavailable */ }
}
export function setUser(u) {
  state.user = u;
  // Never show one account's draft to another on a shared browser.
  if (state.draft.owner && state.draft.owner !== u?.email) { state.draft = blank(); try { localStorage.removeItem('sg_draft'); } catch { /* ignore */ } }
}
