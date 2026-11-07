import { readFile, writeFile } from 'node:fs/promises';
import { Format, NtExecutable, NtExecutableResource } from 'pe-library';
import { Data, Resource } from 'resedit';

export async function setWindowsIcon(executablePath, iconPath) {
  // This is a disposable staging copy. Resource edits remove Electron's original
  // signature; Lucidity distribution signing happens after packaging.
  const executable = NtExecutable.from(await readFile(executablePath), { ignoreCert: true });
  const resources = NtExecutableResource.from(executable);
  const section = executable.getSectionByEntry(Format.ImageDirectoryEntry.Resource);
  const groups = Resource.IconGroupEntry.fromEntries(resources.entries);
  if (!section || !groups.length) throw new Error('Electron has no application icon resource.');
  const icons = Data.IconFile.from(await readFile(iconPath)).icons.map((entry) => entry.data);
  for (const group of groups) {
    Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group.id, group.lang, icons);
  }
  // Keep the resource section within its original allocation so code and
  // relocation sections retain their addresses. Oversized artwork fails closed.
  const data = resources.generateResourceData(section.info.virtualAddress, executable.getFileAlignment(), true, false);
  if (data.rawSize > section.info.virtualSize) throw new Error('Icon exceeds the original resource allocation.');
  executable.setSectionByEntry(Format.ImageDirectoryEntry.Resource, { info: { ...section.info }, data: data.bin });
  await writeFile(executablePath, Buffer.from(executable.generate()));
}
