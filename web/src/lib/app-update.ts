/** Never interrupt playback, an editor, or an offline session to install a web update. */
export function canRefreshApp(state: { pending: boolean; visible: boolean; online: boolean; playing: boolean; editing: boolean }) {
  return state.pending && state.visible && state.online && !state.playing && !state.editing;
}
