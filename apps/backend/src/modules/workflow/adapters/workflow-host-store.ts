import { PrismaWorkflowHostRunLifecycleStore } from "./workflow-host-store/run-lifecycle-store.js";

import type { WorkflowHostStore } from "../application/index.js";

export class PrismaWorkflowHostStore extends PrismaWorkflowHostRunLifecycleStore implements WorkflowHostStore {}
