import { useEffect, useRef } from "preact/hooks";
import type { Hit, SearchLevel } from "../view/index.ts";
import { SEARCH_PLACEHOLDER } from "../view/index.ts";
import { Glyph, Sigil } from "./marks.tsx";
import { Found } from "./prose.tsx";
import { Notes } from "./thread.tsx";
import { CONTROLS } from "./words.ts";

interface SearchProps {
  search: SearchLevel;
  current: string | undefined;
  retry: string | undefined;
  back: () => void;
  type: (query: string) => void;
  open: (hit: Hit) => void;
}

function HitRow({ hit, found, current, open }: { hit: Hit; found: readonly string[]; current: boolean; open: () => void }) {
  return (
    <button class="hrow" type="button" aria-current={current} onClick={open}>
      <span class={`h-who ${hit.look === undefined ? "pg-you" : `pg-${hit.look.pigment}`}`}>
        <Sigil look={hit.look} size="s12" />
        <span>{hit.name}</span>
      </span>
      <time>{hit.when}</time>
      <span class="h-in">
        {hit.detail}
        {hit.tags.map((tag) => (
          <span key={tag} class="tag">
            {tag}
          </span>
        ))}
      </span>
      <span class="h-said">
        <Found text={hit.said} found={found} />
      </span>
    </button>
  );
}

export function SearchView({ search, current, retry, back, type, open }: SearchProps) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  const [first] = search.hits;
  return (
    <>
      <div class="list-top">
        <header class="head">
          <button class="ib only-narrow" type="button" aria-label={CONTROLS.backToAgents} onClick={back}>
            <Glyph name="back" />
          </button>
          <label class="find-box stepbox">
            <Glyph name="find" />
            <input
              ref={field}
              class="find"
              type="search"
              enterkeyhint="search"
              autocomplete="off"
              spellcheck={false}
              value={search.query}
              placeholder={SEARCH_PLACEHOLDER}
              aria-label={SEARCH_PLACEHOLDER}
              onInput={(event) => type(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && first !== undefined) {
                  event.preventDefault();
                  open(first);
                } else if (event.key === "Escape" && search.query !== "") {
                  event.preventDefault();
                  event.stopPropagation();
                  type("");
                }
              }}
            />
          </label>
        </header>
      </div>
      <div class="body">
        <div class="scroll hits">
          <Notes notes={search.notes} retry={retry} />
          {search.said !== undefined && <p class={search.hits.length > 0 ? "tally" : "hint"}>{search.said}</p>}
          {search.hits.map((hit) => (
            <HitRow key={hit.id} hit={hit} found={search.terms} current={hit.id === current} open={() => open(hit)} />
          ))}
        </div>
      </div>
    </>
  );
}
