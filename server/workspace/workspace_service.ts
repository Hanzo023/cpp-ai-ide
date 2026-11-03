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
      .filter((f) => f.endsWith('.cpp') || f.endsWith('.h') || f.endsWith('.txt') || f.endsWith('.hpp'))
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

  public saveFile(name: string, content: string): ProjectFile {
    const safeName = path.basename(name);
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
    const safeName = path.basename(name);
    const filePath = path.join(this.workspaceDir, safeName);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return true;
    }
    return false;
  }

  public renameFile(oldName: string, newName: string): boolean {
    const oldPath = path.join(this.workspaceDir, path.basename(oldName));
    const newPath = path.join(this.workspaceDir, path.basename(newName));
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
