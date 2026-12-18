"use client";

import { DeploymentWorkspace } from "@/components/DeploymentWorkspace";
import { PageHeader } from "@/components/PageHeader";

export default function DeploymentsPage() {
  return (
    <div className="gc-page gc-page--wide">
      <PageHeader
        eyebrow="Workloads"
        title="Deployments"
        description="Deploy a new app or manage what’s already running."
      />
      <DeploymentWorkspace />
    </div>
  );
}
