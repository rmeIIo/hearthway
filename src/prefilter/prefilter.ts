import type { JobCandidate } from '../connectors/types.js';
import type { Preferences } from '../persona/schema.js';
import { levelOf, normalizeText } from './levels.js';

// Lookarounds instead of \b, so that terms like `c++` or `.net` still match.
const wordRegex = (term: string) => {
  const escaped = normalizeText(term).replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u');
};

const compile = (terms: string[]) =>
  terms
    .filter((term) => normalizeText(term))
    .map((term) => ({ term, regex: wordRegex(term) }));

const REMOTE = compile(['remote', 'remoto', 'anywhere', 'work from home']);

/** Compiles the preferences once; the result returns a discard reason or null. */
export function prefilter(
  prefs: Preferences,
): (job: Pick<JobCandidate, 'title' | 'location'>) => string | null {
  const blocklist = compile(prefs.blocklist);
  const allowlist = compile(prefs.allowlist);
  // ponytail: unknown preference levels are ignored, tighten the persona
  // schema later.
  const levels = [
    ...new Set(prefs.level.map(levelOf).filter((level) => level !== undefined)),
  ];
  const [home] = compile([prefs.location]);

  return (job) => {
    const title = normalizeText(job.title);
    const location = normalizeText(job.location ?? '');

    const blocked = blocklist.find(({ regex }) => regex.test(title));
    if (blocked) return `blocklist: ${blocked.term}`;
    if (allowlist.length && !allowlist.some(({ regex }) => regex.test(title))) {
      return 'allowlist: no allowed term';
    }

    // A title such as `Mid/Senior` is kept if any of its levels is wanted.
    const found = title
      .split(/[^\p{L}\p{N}]+/u)
      .map(levelOf)
      .filter((level) => level !== undefined);
    if (
      levels.length &&
      found.length &&
      !found.some((level) => levels.includes(level))
    ) {
      return `level: ${found.join(', ')} not in ${levels.join(', ')}`;
    }

    const remote = REMOTE.some(
      ({ regex }) => regex.test(title) || regex.test(location),
    );
    if (remote) {
      return prefs.remote === 'no'
        ? 'remote: remote job, persona excludes remote'
        : null;
    }
    // Without a location there is no telling where the job is.
    if (!location) return null;
    if (prefs.remote === 'yes') {
      return 'remote: on-site job, persona wants remote';
    }
    if (home && !home.regex.test(location)) {
      return `location: ${job.location} is not ${prefs.location}`;
    }
    return null;
  };
}
