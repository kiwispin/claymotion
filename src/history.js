const DEFAULT_LIMIT = 80;

export class HistoryStack {
  constructor(limit = DEFAULT_LIMIT) {
    this.limit = limit;
    this.undoStack = [];
    this.redoStack = [];
  }

  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }

  push(snapshotJson, meta = {}) {
    if (typeof snapshotJson !== 'string') return;
    this.undoStack.push({ json: snapshotJson, meta: { ...meta } });
    if (this.undoStack.length > this.limit) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  canUndo() {
    return this.undoStack.length > 0;
  }

  canRedo() {
    return this.redoStack.length > 0;
  }

  undo(currentJson, currentMeta = {}) {
    if (!this.undoStack.length) return null;
    this.redoStack.push({ json: currentJson, meta: { ...currentMeta } });
    return this.undoStack.pop();
  }

  redo(currentJson, currentMeta = {}) {
    if (!this.redoStack.length) return null;
    this.undoStack.push({ json: currentJson, meta: { ...currentMeta } });
    return this.redoStack.pop();
  }
}
