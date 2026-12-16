# judge-consistency bench

Asks each Jev judge the same question several times and counts how often its decision changes. It needs no answer key. Each repeat carries a fresh `uid` in the state, so no cache along the way answers it.

Covered today: rerank (the 25 queries in `../judge-relevance/queries.json`, with the hits fetched once per query) and the scribe gate (the first notes in `Learnings/`, each judged as a draft against its nearest neighbours). Overlap, decide check and capture come later.

    pnpm --dir cli exec tsx ../bench/judge-consistency/run.mts --runs 5 --drafts 10
    pnpm --dir cli exec tsx ../bench/judge-consistency/run.mts --self-check

A live run calls the TypeSafe API (runs x (queries + drafts) requests) and needs the judge enabled and the watcher up. Results go to stdout and the gitignored `results/`; numbers stay in the maintainer vault (TypeSafe MCA 2.3(f)).
