import { ProjectGroupsPanel } from "@/components/ProjectGroupsPanel";
export default async function ProjectPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ start?: string }> }) {
  const [{ slug }, { start }] = await Promise.all([params, searchParams]);
  return <div className="gc-page gc-page--wide"><ProjectGroupsPanel projectSlug={slug} launchOnOpen={start === "deploy"} /></div>;
}
