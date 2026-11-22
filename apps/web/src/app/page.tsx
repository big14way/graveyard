import Link from "next/link";
import { RepoForm } from "@/components/RepoForm";
import { SpriteIcon } from "@/components/SpriteIcon";
import { EXAMPLE_LIST } from "@/data/examples";
import { FILE_GHOST, GHOST, GRAVE, HOUSE, TOMBSTONE } from "@/scene/sprites";

const KINDS = [
  {
    sprite: GHOST,
    name: "Ghosts",
    what: "Dead code",
    how: "Exports and files that nothing in the repository imports, found by walking the real import graph.",
  },
  {
    sprite: HOUSE,
    name: "Haunted houses",
    what: "Bus factor of one",
    how: "Files where one person wrote at least 80% of the lines and has not committed for 180 days.",
  },
  {
    sprite: TOMBSTONE,
    name: "Cursed files",
    what: "Bug hotspots",
    how: "Files in the top 10% for changes this year that also needed three or more bug fixes.",
  },
  {
    sprite: GRAVE,
    name: "Graves",
    what: "Abandoned branches",
    how: "Branches that were never merged and have had no commits for 90 days.",
  },
];

export default function HomePage() {
  return (
    <main className="home">
      <div className="sky" aria-hidden="true">
        <span className="moon" />
      </div>
      <section className="hero">
        <div className="hero-ghosts" aria-hidden="true">
          <SpriteIcon sprite={GHOST} scale={5} className="float a" />
          <SpriteIcon sprite={FILE_GHOST} scale={4} className="float b" />
        </div>
        <h1>Graveyard</h1>
        <p className="tagline">Your repo, haunted by its own code.</p>
        <p className="lede">
          Paste a GitHub repository. Graveyard digs up the dead code, the files only one person understands, the files that keep breaking
          and the branches nobody came back for, and shows the evidence for each one.
        </p>
        <RepoForm />
        {EXAMPLE_LIST.length > 0 && (
          <div className="examples">
            <p>Or walk through one we dug earlier:</p>
            <ul>
              {EXAMPLE_LIST.map((example) => (
                <li key={example.slug}>
                  <Link className="button ghost" href={`/r/${example.slug}`}>
                    {example.slug}
                    <span>{example.blurb}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className="kinds" aria-labelledby="kinds-title">
        <h2 id="kinds-title">What lives in a graveyard</h2>
        <ul>
          {KINDS.map((kind) => (
            <li key={kind.name}>
              <div className="kind-art">
                <SpriteIcon sprite={kind.sprite} scale={4} />
              </div>
              <h3>{kind.name}</h3>
              <p className="kind-what">{kind.what}</p>
              <p>{kind.how}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="promise" aria-labelledby="promise-title">
        <h2 id="promise-title">Not just a costume</h2>
        <ul>
          <li>
            <h3>Evidence for everything</h3>
            <p>
              Click any sprite to see the file, the line, the dates and the reason it was flagged, with a link to the exact commit on
              GitHub.
            </p>
          </li>
          <li>
            <h3>Honest about doubt</h3>
            <p>
              If code might be loaded dynamically or by a framework, the ghost is drawn faint and marked uncertain. Graveyard never offers
              to delete those.
            </p>
          </li>
          <li>
            <h3>Boring mode</h3>
            <p>
              The same findings as a sortable table with JSON and CSV export, for the people who want a spreadsheet instead of a seance.
            </p>
          </li>
        </ul>
      </section>

      <footer className="site-footer">
        <p>
          Built with <a href="https://kiro.dev">Kiro</a> for Kiroween 2026. Open source under the MIT license on{" "}
          <a href="https://github.com/big14way/graveyard">GitHub</a>.
        </p>
      </footer>
    </main>
  );
}
