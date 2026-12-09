/**
 * Something a Studio pane shows for a while in place of its own body, until it's closed (its body stays as it was,
 * underneath): the Code pane showing a version's changes, or the draft against the task's code that changed elsewhere.
 * Each kind has a body in the Desk's PANE_VIEWS.
 */
export type PaneView = { kind: "changes"; reply: number } | { kind: "theirs" };
