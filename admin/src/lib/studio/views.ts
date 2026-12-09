/**
 * Something a Studio pane shows for a while in place of its own body, until it's closed (its body stays as it was,
 * underneath): for now, the Code pane showing a version's changes. Each kind has a body in the Desk's PANE_VIEWS.
 */
export type PaneView = { kind: "changes"; reply: number };
