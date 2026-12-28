import { RELAY_CODE_CONTROLLER_MS, RelayCodeControllerSchema, type RelayCodeControllerState } from '@lucidity/shared';
import { VerifiedCodeAdmission } from './verifiedCodeAdmission.js';

type AdmissionInputs = Omit<ConstructorParameters<typeof VerifiedCodeAdmission>[0], 'identity'>;
type Controller = NonNullable<RelayCodeControllerState['controller']>;
export type CodeHolder = { accountId: string; deviceId: string; generation: string };

/** Only the current, registered daemon WebSocket feeds this boundary.
 * The observation rotates the controller fence. A separate verified write session is
 * still required by admission, even for the observed device. */
export class RelayCodeController {
  readonly gate: VerifiedCodeAdmission;
  private nonce?: string;
  private accountId?: string;
  private sequence = 0;
  private controller?: Controller;
  /** Who the newest frame named, or nobody. */
  private named?: CodeHolder;
  private reachable = false;
  private readonly retainHolder: boolean;
  private readonly now: () => number;

  constructor(private readonly computerId: string, private readonly protocol: number, runtimeVersion: string,
    deps: AdmissionInputs & { retainHolder?: boolean }) {
    this.now = deps.now ?? Date.now;
    this.retainHolder = !!deps.retainHolder;
    this.gate = new VerifiedCodeAdmission({ ...deps, identity: () => {
      const accountId = this.holder()?.accountId;
      if (accountId) return { accountId, computerId, protocol, runtimeVersion };
    } });
  }

  /** Whether the relay can currently forward messages here. */
  get relayReachable() { return this.reachable; }

  /** While the relay is away, the device it named last still holds control. A silent network
   * death outlives the relay's short lease, so a lapsed lease does not end that either: only the
   * relay naming someone else, or nobody, does. Without retention, control ends with the lease. */
  holder(): CodeHolder | undefined {
    if (this.reachable) {
      // Until registration the relay can already forward a new holder's message without naming it.
      if (!this.nonce) return;
      const controller = this.current();
      if (controller && this.accountId)
        return { accountId: this.accountId, deviceId: controller.deviceId, generation: controller.generation };
      if (!this.retainHolder) return;
    }
    return this.named;
  }

  /** The socket is open, so the relay may forward before registration completes. */
  opened() { this.reachable = true; }

  connected(nonce: string) {
    this.revoke();
    this.reachable = true;
    this.nonce = nonce;
  }

  disconnect() {
    this.reachable = false;
    if (this.retainHolder && this.named) this.clearLease();
    else this.revoke();
  }

  /** The relay refused this computer, or said something that does not fit it. */
  revoke() {
    this.clearLease();
    this.named = undefined;
    this.gate.assignController(this.gate.fence);
  }

  private clearLease() {
    this.nonce = undefined;
    this.sequence = 0;
    this.accountId = undefined;
    this.controller = undefined;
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
      this.revoke();
      return;
    }
    this.sequence = state.sequence;
    this.accountId = state.accountId;
    // A renewal that arrives after a lapse is the same tenure, so it must not retire it.
    const previous = this.retainHolder ? this.named : this.current();
    const now = this.now();
    // Cap remote validity even if a clock or relay is misconfigured.
    this.controller = state.controller && state.controller.expiresAt > now
      ? { ...state.controller, expiresAt: Math.min(state.controller.expiresAt, now + RELAY_CODE_CONTROLLER_MS) }
      : undefined;
    if (previous?.generation !== this.controller?.generation ||
        previous?.deviceId !== this.controller?.deviceId)
      this.gate.assignController(this.gate.fence, this.controller?.deviceId);
    this.named = this.controller &&
      { accountId: state.accountId, deviceId: this.controller.deviceId, generation: this.controller.generation };
  }
}
