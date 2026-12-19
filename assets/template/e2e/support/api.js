/**
 * Talking to the API directly, for the parts of a test that are set-up rather
 * than the thing under test. Creating a person through the UI in every test
 * would make the suite slow and make one broken form fail everything.
 *
 * Every client presents its own X-Forwarded-For. The backend's rate limits are
 * real and unchanged; with one proxy hop trusted (see scripts/start-backend.mjs)
 * each test is simply a different caller, as it would be in the world.
 */
import { randomBytes } from 'node:crypto';
import { API, SITE } from './env.js';
import { INVITATION, latestMail } from './mailbox.js';
import { nextCode, skipSpentSteps } from './two-step.js';

export const uniqueIp = () => {
  const [a, b, c] = randomBytes(3);
  return `10.${a}.${b}.${c}`;
};

export const uniqueEmail = (label = 'person') =>
  `test-e2e-${label}-${randomBytes(4).toString('hex')}@test.invalid`;

/**
 * A session response as the browser keeps it: exactly what
 * frontend/src/lib/auth/session.ts `storeSession` writes to localStorage.
 */
export function toStoredSession(body) {
  const now = Date.now();
  return {
    token: body.token,
    expiresAt: now + body.expiresIn * 1000,
    endsAt: now + body.endsIn * 1000,
    issuedAt: now,
    user: body.user,
  };
}

export class Api {
  /** @param {import('@playwright/test').APIRequestContext} request */
  constructor(request, ip = uniqueIp()) {
    this.request = request;
    this.ip = ip;
  }

  /** @returns {Promise<{ status: number, body: any }>} */
  async call(method, path, { token, body, multipart } = {}) {
    const response = await this.request.fetch(API + path, {
      method,
      headers: {
        origin: SITE,
        'x-forwarded-for': this.ip,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { data: body }),
      ...(multipart === undefined ? {} : { multipart }),
      failOnStatusCode: false,
    });
    const text = await response.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: response.status(), body: parsed };
  }

  /** POST /auth/login as it answers: a session, or `{ twoStep, challenge }`. */
  login({ email, password }) {
    return this.call('POST', '/auth/login', { body: { email, password } });
  }

  /**
   * Signs in and returns the session the browser would store. Throws on
   * refusal. When two-step login is on, `secret` (codes from it) or
   * `backupCode` answers the second step; when it is required and not set up,
   * it is set up on the way (the new secret is then on the result's `twoStep`).
   */
  async signIn({ email, password, secret, backupCode }) {
    const { status, body } = await this.login({ email, password });
    if (status !== 200) throw new Error(`sign-in as ${email} answered ${status}`);
    return this.continueSignIn(body, { secret, backupCode, who: email });
  }

  /** From a login or set-password answer to a session: verifies, or sets two-step up, as asked. */
  async continueSignIn(answer, { secret, backupCode, who = 'someone' } = {}) {
    if (answer.token) return toStoredSession(answer);
    if (answer.twoStep === 'setup') {
      const { session } = await this.setUpTwoStep(answer.challenge);
      return session;
    }
    if (backupCode) return this.verify(answer.challenge, backupCode, who);
    if (!secret) throw new Error(`${who} has two-step login on: pass their secret`);

    // A code another worker already spent for this secret is refused: wait for a fresh step.
    for (let attempt = 1; ; attempt += 1) {
      const code = await nextCode(secret);
      const { status, body } = await this.call('POST', '/auth/two-step/verify', { body: { challenge: answer.challenge, code } });
      if (status === 200) return toStoredSession(body);
      if (status !== 400 || attempt === 3) throw new Error(`two-step verify for ${who} answered ${status}: ${JSON.stringify(body)}`);
      skipSpentSteps(secret);
    }
  }

  async verify(challenge, code, who = 'someone') {
    const { status, body } = await this.call('POST', '/auth/two-step/verify', { body: { challenge, code } });
    if (status !== 200) throw new Error(`two-step verify for ${who} answered ${status}: ${JSON.stringify(body)}`);
    return toStoredSession(body);
  }

  /**
   * Sets two-step login up and turns it on: with a sign-in challenge (returns
   * the session too), or self-service with a session. Returns the secret and
   * the backup codes, as the person would have saved them.
   */
  async setUpTwoStep(challengeOrSession) {
    const viaChallenge = typeof challengeOrSession === 'string';
    const auth = viaChallenge ? { body: { challenge: challengeOrSession } } : { token: challengeOrSession.token };

    const setup = await this.call('POST', '/auth/two-step/setup', { ...auth, ...(viaChallenge ? {} : { body: {} }) });
    if (setup.status !== 200) throw new Error(`two-step setup answered ${setup.status}: ${JSON.stringify(setup.body)}`);
    const { secret } = setup.body;

    const code = await nextCode(secret);
    const activate = await this.call('POST', '/auth/two-step/activate', {
      ...auth,
      body: { ...(viaChallenge ? { challenge: challengeOrSession } : {}), code },
    });
    if (activate.status !== 200) throw new Error(`two-step activate answered ${activate.status}: ${JSON.stringify(activate.body)}`);
    return {
      secret,
      backupCodes: activate.body.backupCodes,
      ...(viaChallenge ? { session: toStoredSession(activate.body) } : {}),
    };
  }

  /** Invites someone. Returns their id and address; they have no password yet. */
  async invite(session, { name = 'E2E Person', email = uniqueEmail(), role = 'editor', ...rest } = {}) {
    const { status, body } = await this.call('POST', '/admin/users', {
      token: session.token,
      body: { name, email, role, ...rest },
    });
    if (status !== 201) throw new Error(`inviting ${email} answered ${status}: ${JSON.stringify(body)}`);
    return { id: body.user.id, name, email, role, invitationSent: body.invitationSent };
  }

  /** The newest invitation link sent to `email`; it is printed a moment after the invite answers. */
  async invitationToken(email) {
    return (await waitFor(() => latestMail(email, INVITATION), `an invitation to ${email}`)).token;
  }

  /**
   * A person who has genuinely set up: invited, then chose a password from the
   * link. Returns their credentials and a live session. `twoStep: true` turns
   * two-step login on for them as well; a person invited with
   * `twoStepRequired` sets it up while choosing the password, as they must.
   * Either way the secret and backup codes come back on the result.
   */
  async activatedPerson(inviter, { password = 'e2e-long-enough-password', twoStep = false, ...invite } = {}) {
    const person = await this.invite(inviter, invite);
    const token = await this.invitationToken(person.email);

    const { status, body } = await this.call('POST', '/auth/set-password', { body: { token, password } });
    if (status !== 200) throw new Error(`setting a password for ${person.email} answered ${status}`);

    if (body.twoStep === 'setup') {
      const { session, secret, backupCodes } = await this.setUpTwoStep(body.challenge);
      return { ...person, password, session, secret, backupCodes };
    }
    const session = toStoredSession(body);
    if (!twoStep) return { ...person, password, session };

    const { secret, backupCodes } = await this.setUpTwoStep(session);
    return { ...person, password, session: { ...session, user: { ...session.user, twoStep: true } }, secret, backupCodes };
  }
}

/** Polls until something is there. For set-up code, where `expect.poll` does not apply. */
export async function waitFor(read, what, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
