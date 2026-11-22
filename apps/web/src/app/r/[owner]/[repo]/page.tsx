import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Graveyard } from "@/components/Graveyard";
import { parseRepoInput } from "@/lib/repo";

type Params = Promise<{ owner: string; repo: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { owner, repo } = await params;
  return { title: `${decodeURIComponent(owner)}/${decodeURIComponent(repo)}` };
}

export default async function RepoPage({ params }: { params: Params }) {
  const { owner, repo } = await params;
  const ref = parseRepoInput(`${decodeURIComponent(owner)}/${decodeURIComponent(repo)}`);
  if (!ref) notFound();
  return <Graveyard repo={`${ref.owner}/${ref.name}`} />;
}
