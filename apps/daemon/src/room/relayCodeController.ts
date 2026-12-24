import { RELAY_CODE_CONTROLLER_MS, RelayCodeControllerSchema, type RelayCodeControllerState } from '@lucidity/shared';
import { VerifiedCodeAdmission } from './verifiedCodeAdmission.js';

type AdmissionInputs = Omit<ConstructorParameters<typeof VerifiedCodeAdmission>[0], 'identity'>;
type Controller = NonNullable<RelayCodeControllerState['controller']>;

/** Only the current, registered daemon WebSocket feeds this boundary.
 * The observation rotates the controller fence. A separate verified write session is
 * still required by admission, even for the observed device. */
export class RelayCodeController {
  readonly gate: VerifiedCodeAdmission;
  private nonce?: string;
  private accountId?: string;
  private sequence = 0;
  private controller?: Controller;
  private readonly now: () => number;

  constructor(private readonly computerId: string, private readonly protocol: number, runtimeVersion: string, deps: AdmissionInputs) {
    this.now = deps.now ?? Date.now;
    this.gate = new VerifiedCodeAdmission({ ...deps, identity: () => {
      if (this.accountId && this.current())
        return { accountId: this.accountId, computerId, protocol, runtimeVersion };
    } });
  }

  connected(nonce: string) {
    this.disconnect();
    this.nonce = nonce;
  }

  disconnect() {
    this.nonce = undefined;
    this.sequence = 0;
    this.accountId = undefined;
    this.controller = undefined;
    this.gate.assignController(this.gate.fence);
  }

  private current() {
    return this.controller && this.controller.expiresAt > this.now() ? this.controller : undefined;
  }

  accept(raw: unknown) {
    const parsed = RelayCodeControllerSchema.safeParse(raw);
    if (!parsed.success) return;
    const state = parsed.data;
    if (state.nonce !== this.nonce || state.sequence <= this.sequence) return;
    if (state.computerId !== this.computerId || state.protocol !== this.protocol ||
        (this.accountId && state.accountId !== this.accountId)) {
      this.disconnect();
      return;
    }
    this.sequence = state.sequence;
    this.accountId = state.accountId;
    const previous = this.current();
    const now = this.now();
    // Cap remote validity even if a clock or relay is misconfigured.
    this.controller = state.controller && state.controller.expiresAt > now
      ? { ...state.controller, expiresAt: Math.min(state.controller.expiresAt, now + RELAY_CODE_CONTROLLER_MS) }
      : undefined;
    if (previous?.generation !== this.controller?.generation ||
        previous?.deviceId !== this.controller?.deviceId)
      this.gate.assignController(this.gate.fence, this.controller?.deviceId);
  }
}
