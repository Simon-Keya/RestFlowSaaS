// apps/api/src/jobs/projection-rebuild.processor.ts
import { Process, Processor } from '@nestjs/bull';
import { Injectable, Logger } from '@nestjs/common';
import type { Job } from 'bull';

@Processor('projection-rebuild')
@Injectable()
export class ProjectionRebuildProcessor {
  private readonly logger = new Logger(ProjectionRebuildProcessor.name);

  @Process('rebuild-all')
  async handleRebuildAll(job: Job<{ shopId?: string }>) {
    const shopId = job.data?.shopId?.trim();
    if (!shopId) {
      throw new Error('shopId is required for a projection rebuild');
    }

    // SAFETY: the current projection engine can consume physical FEFO batches.
    // Replaying historical events through it is not a read-model-only rebuild.
    // Keep this operation disabled until projection replay is separated from
    // physical stock mutation and has deterministic replay/concurrency tests.
    this.logger.error(
      `Projection rebuild refused for shop ${shopId}: replay may mutate physical stock. No data was changed by this job.`,
    );
    throw new Error(
      'Full projection rebuild is disabled until stock mutations are separated from projection replay.',
    );
  }
}
