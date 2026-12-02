import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { CrossTenantAccess } from '../src/common/tenancy/cross-tenant-access';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  calibrationCountryOf,
  CalibrationRow,
  calibrationPairs,
  calibrationReport,
  newestEvidence,
} from '../src/scoring/calibration';

const DONE = 'DONE';

async function main(): Promise<void> {
  const country = calibrationCountryOf(process.argv.slice(2));
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['warn', 'error'],
  });
  try {
    const prisma = app.get(PrismaService);
    const keywords = await app
      .get(CrossTenantAccess)
      .becauseThisWorkIsNotOwnedByOneWorkspace(
        'the calibration report compares every scored or inspected app store keyword',
        () =>
          prisma.keyword.findMany({
            where: { store: 'APP_STORE', ...(country ? { country } : {}) },
            select: {
              text: true,
              metrics: {
                orderBy: { date: 'desc' },
                take: 1,
                select: { date: true, formulaVersion: true, stats: true },
              },
              inspections: {
                where: { status: DONE, completedAt: { not: null } },
                orderBy: { completedAt: 'desc' },
                take: 1,
                select: {
                  completedAt: true,
                  formulaVersion: true,
                  stats: true,
                },
              },
            },
          }),
      );
    const rows: CalibrationRow[] = keywords.flatMap(
      ({ text, metrics, inspections }) =>
        newestEvidence(text, [
          ...metrics.map(({ date, formulaVersion, stats }) => ({
            at: date,
            formulaVersion,
            stats,
          })),
          ...inspections.flatMap(({ completedAt, formulaVersion, stats }) =>
            completedAt ? [{ at: completedAt, formulaVersion, stats }] : [],
          ),
        ]),
    );
    const report = calibrationReport(calibrationPairs(rows));
    if (report.status === 'not_enough_data') {
      console.log(
        `not enough data${country ? ` in ${country}` : ''}: ${report.pairs} keywords carry both an estimate and an Apple value`,
      );
      return;
    }
    console.table({
      pairs: report.pairs,
      spearman: Number(report.spearman.toFixed(3)),
      meanAbsoluteError: Number(report.meanAbsoluteError.toFixed(1)),
      meanSignedError: Number(report.meanSignedError.toFixed(1)),
    });
    console.table(
      report.largest.map((pair) => ({
        keyword: pair.keyword,
        estimated: Math.round(pair.estimated * 10),
        official: pair.official,
        error: Math.round(pair.error),
        reach: pair.reach,
        flags: pair.flags.join(' '),
      })),
    );
  } finally {
    await app.close();
  }
}

void main();
