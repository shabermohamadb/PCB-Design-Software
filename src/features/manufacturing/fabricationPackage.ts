/** FLOZ ECA - Collects every fabrication file of a project into one ZIP archive */

import JSZip from 'jszip';
import { ApexProject } from '@core/types';
import { ExportedFile, KiCadExporter } from './kicadExporter';
import { BOMGenerator, PickAndPlaceGenerator } from './bomGenerator';
import { ExcellonDrillGenerator } from './excellonDrill';
import { GerberGenerator, withFreshZones } from './gerberGenerator';
import { ManufacturingMetrics, ManufacturingReportGenerator } from './manufacturingReport';

export const packageName = (project: ApexProject): string => project.metadata.name.trim().replace(/[^\w.-]+/g, '_') || 'project';

export function fabricationFiles(source: ApexProject, metrics?: ManufacturingMetrics): ExportedFile[] {
  const project = withFreshZones(source);
  const base = packageName(project);
  return [
    ...GerberGenerator.fabricationLayers(project).map(({ id, ext }) => ({ name: `gerber/${base}.${ext}`, content: GerberGenerator.generateLayer(project, id) })),
    ...ExcellonDrillGenerator.generateFiles(project).map((f) => ({ name: `gerber/${base}${f.suffix}`, content: f.content })),
    { name: `assembly/${base}_BOM.csv`, content: BOMGenerator.exportCSV(project) },
    { name: `assembly/${base}_PickAndPlace.csv`, content: PickAndPlaceGenerator.generate(project) },
    ...KiCadExporter.exportProject(project).map((f) => ({ name: `kicad/${f.name}`, content: f.content })),
    { name: `${base}_Manufacturing_Report.txt`, content: ManufacturingReportGenerator.generateTextReport(project, metrics) },
  ];
}

export async function buildFabricationZip(project: ApexProject, metrics?: ManufacturingMetrics): Promise<Uint8Array> {
  const zip = new JSZip();
  fabricationFiles(project, metrics).forEach((f) => zip.file(f.name, f.content));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
