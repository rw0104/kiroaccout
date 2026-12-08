import type { OfficialKeysService } from './officialApiKeys'
import type { OfficialKeyCreationState } from '../shared/officialApiKeys'
export type ManagedShutdownPurpose = 'quit' | 'update'
export class ManagedShutdownCancelled extends Error {
  constructor() {
    super('已取消退出，请先处理待保存的官方Key结果。')
    this.name = 'ManagedShutdownCancelled'
  }
}
export class ManagedShutdownBusy extends Error {
  constructor() {
    super('另一项退出或更新准备正在进行，请等待其结束。')
    this.name = 'ManagedShutdownBusy'
  }
}
/** Shared pre-quit/update gate. Call before any other runtime is disposed or any installer is dispatched. */
export class ManagedShutdownGate {
  private readonly deps: {
    keys():
      | Pick<OfficialKeysService, 'prepareShutdown' | 'resumeCreations' | 'discardPendingCreations'>
      | undefined
    confirmDiscard(
      state: OfficialKeyCreationState,
      purpose: ManagedShutdownPurpose
    ): Promise<boolean>
  }
  private pending?: Promise<void>
  private pendingPurpose?: ManagedShutdownPurpose
  private approved = false
  private discardOnCommit = false
  constructor(deps: {
    keys():
      | Pick<OfficialKeysService, 'prepareShutdown' | 'resumeCreations' | 'discardPendingCreations'>
      | undefined
    confirmDiscard(
      state: OfficialKeyCreationState,
      purpose: ManagedShutdownPurpose
    ): Promise<boolean>
  }) {
    this.deps = deps
  }
  get prepared(): boolean {
    return this.approved
  }
  prepare(purpose: ManagedShutdownPurpose, prepareOther: () => Promise<void>): Promise<void> {
    if (this.pending)
      return this.pendingPurpose === purpose
        ? this.pending
        : Promise.reject(new ManagedShutdownBusy())
    const keys = this.deps.keys()
    // prepareShutdown synchronously closes the admission gate, even when there are no pending Creates.
    const drained = keys?.prepareShutdown()
    const work = async (): Promise<void> => {
      try {
        const state = await drained
        let discard = false
        if (state && (state.unsaved > 0 || state.uncertain > 0)) {
          if (!(await this.deps.confirmDiscard(state, purpose)))
            throw new ManagedShutdownCancelled()
          discard = true
        }
        await prepareOther()
        this.discardOnCommit = discard
        this.approved = true
      } catch (error) {
        this.approved = false
        this.discardOnCommit = false
        keys?.resumeCreations()
        throw error
      }
    }
    const task = work()
    this.pending = task
    this.pendingPurpose = purpose
    void task
      .finally(() => {
        if (this.pending === task) {
          this.pending = undefined
          this.pendingPurpose = undefined
        }
      })
      .catch(() => {})
    return task
  }
  /** Also call for an installer failure after successful preparation. */
  commit(): void {
    if (!this.approved || this.pending) throw new ManagedShutdownBusy()
    if (this.discardOnCommit) this.deps.keys()?.discardPendingCreations()
    this.discardOnCommit = false
  }
  resume(): void {
    if (this.pending) return
    this.approved = false
    this.discardOnCommit = false
    this.deps.keys()?.resumeCreations()
  }
}
