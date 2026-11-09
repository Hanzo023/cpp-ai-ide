import fs from 'fs';
import path from 'path';
import { ProjectFile } from '../../src/types';

export class WorkspaceService {
  private workspaceDir: string;

  constructor() {
    this.workspaceDir = path.resolve(process.cwd(), 'workspace');
    if (!fs.existsSync(this.workspaceDir)) {
      fs.mkdirSync(this.workspaceDir, { recursive: true });
    }
  }

  public getFiles(): ProjectFile[] {
    if (!fs.existsSync(this.workspaceDir)) return [];
    const files = fs.readdirSync(this.workspaceDir);
    return files
      .filter((f) => !f.startsWith('.') && fs.statSync(path.join(this.workspaceDir, f)).isFile())
      .map((fileName) => {
        const filePath = path.join(this.workspaceDir, fileName);
        const content = fs.readFileSync(filePath, 'utf8');
        return {
          id: fileName,
          name: fileName,
          content,
          isDirty: false,
        };
      });
  }

  private resolveSafeName(name: string): string {
    const trimmed = (name || '').trim();
    const base = path.basename(trimmed);
    if (!base || base === '.' || base === '..' || trimmed.includes('/') || trimmed.includes('\\')) {
      throw new Error(`Invalid file name: "${name}" violates workspace boundary.`);
    }
    const resolved = path.resolve(this.workspaceDir, base);
    if (!resolved.startsWith(this.workspaceDir + path.sep)) {
      throw new Error(`Access denied: "${name}" resolves outside workspace.`);
    }
    return base;
  }

  public saveFile(name: string, content: string): ProjectFile {
    const safeName = this.resolveSafeName(name);
    const filePath = path.join(this.workspaceDir, safeName);
    fs.writeFileSync(filePath, content, 'utf8');
    return {
      id: safeName,
      name: safeName,
      content,
      isDirty: false,
    };
  }

  public deleteFile(name: string): boolean {
    const safeName = this.resolveSafeName(name);
    const filePath = path.join(this.workspaceDir, safeName);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return true;
    }
    return false;
  }

  public renameFile(oldName: string, newName: string): boolean {
    const safeOld = this.resolveSafeName(oldName);
    const safeNew = this.resolveSafeName(newName);
    const oldPath = path.join(this.workspaceDir, safeOld);
    const newPath = path.join(this.workspaceDir, safeNew);
    if (fs.existsSync(oldPath) && !fs.existsSync(newPath)) {
      fs.renameSync(oldPath, newPath);
      return true;
    }
    return false;
  }

  public clearWorkspace(): boolean {
    if (fs.existsSync(this.workspaceDir)) {
      const files = fs.readdirSync(this.workspaceDir);
      for (const f of files) {
        try {
          fs.unlinkSync(path.join(this.workspaceDir, f));
        } catch {}
      }
    }
    return true;
  }
}
