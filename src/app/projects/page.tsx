"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

import { ProjectGroupsPanel } from "@/components/ProjectGroupsPanel";

export default function ProjectsPage() {
  return <Suspense fallback={<p>Loading projects…</p>}><ProjectsContent /></Suspense>;
}

function ProjectsContent() {
  const start = useSearchParams().get("start");
  return (
    <div className="gc-page gc-page--wide">
      <ProjectGroupsPanel key={start} startDeployment={start === "deploy" || start === "github"} openGitHubSetup={start === "github"} />
    </div>
  );
}
