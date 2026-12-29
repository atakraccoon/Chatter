import { randomBytes } from 'node:crypto';

const lifetime = 10 * 60 * 1000;
const pendingLimit = 512;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/u;

export class MobileEnrollments {
    #attempts = new Map();
    #tickets = new Map();

    #remove(attempt) {
        clearTimeout(attempt.timer);
        this.#attempts.delete(attempt.id);
        this.#tickets.delete(attempt.ticket);
    }

    #prune() {
        for (const attempt of this.#attempts.values()) {
            if (attempt.expiresAt <= Date.now()) this.#remove(attempt);
        }
    }

    start(username, enrollUrl, binding) {
        this.#prune();
        for (const attempt of this.#attempts.values()) {
            if (attempt.username === username) this.#remove(attempt);
        }
        if (this.#attempts.size >= pendingLimit) return undefined;
        const id = randomBytes(32).toString('base64url');
        const ticket = randomBytes(32).toString('base64url');
        const attempt = { id, ticket, username, enrollUrl, binding, expiresAt: Date.now() + lifetime };
        attempt.timer = setTimeout(() => this.#remove(attempt), lifetime);
        attempt.timer.unref();
        this.#attempts.set(id, attempt);
        this.#tickets.set(ticket, attempt);
        return { attemptId: id, ticket };
    }

    #byTicket(ticket) {
        this.#prune();
        if (typeof ticket !== 'string' || !tokenPattern.test(ticket)) return undefined;
        return this.#tickets.get(ticket);
    }

    enrollmentUrl(ticket) {
        return this.#byTicket(ticket)?.enrollUrl;
    }

    complete(ticket, code) {
        const attempt = this.#byTicket(ticket);
        if (!attempt || attempt.code) return false;
        attempt.code = code;
        this.#tickets.delete(ticket);
        return true;
    }

    claim(id, username, binding) {
        this.#prune();
        const attempt = this.#attempts.get(id);
        if (!attempt || attempt.username !== username || attempt.binding !== binding) {
            return { status: 'expired' };
        }
        if (!attempt.code) return { status: 'pending' };
        this.#remove(attempt);
        return { status: 'complete', code: attempt.code };
    }
}
