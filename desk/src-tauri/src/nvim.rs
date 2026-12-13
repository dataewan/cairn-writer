//! Opens files in the desk's own Neovim, which runs in its own Ghostty window and listens on
//! a socket. Your other Neovims are left alone.

use std::path::{Path, PathBuf};
use std::process::Command;

pub struct Nvim {
    socket: PathBuf,
    binary: Option<PathBuf>,
    /// Ghostty's id for the window we opened, so it can be brought to the front.
    window: Option<String>,
}

impl Nvim {
    pub fn new(data_dir: &Path, binary: Option<PathBuf>) -> Nvim {
        Nvim { socket: data_dir.join("nvim.sock"), binary: binary.or_else(find_nvim), window: None }
    }

    /// Shows `path` at `line`, reusing the desk's Neovim when it's still running.
    pub fn open(&mut self, path: &Path, line: usize) -> Result<(), String> {
        let nvim = self.binary.clone().ok_or("Can't find nvim. Set \"nvim\" in ~/Library/Application Support/cairn/desk.json.")?;
        let path = path.display().to_string();
        if self.socket.exists() && self.remote(&nvim, "1").is_ok() {
            let expr = format!("execute('edit +{line} ' .. fnameescape('{}'))", path.replace('\'', "''"));
            self.remote(&nvim, &expr)?;
            self.focus();
            return Ok(());
        }
        // A socket left behind by a Neovim that's gone would stop a new one listening.
        let _ = std::fs::remove_file(&self.socket);
        let args = [
            nvim.display().to_string(),
            "--listen".into(),
            self.socket.display().to_string(),
            "-c".into(),
            "set autoread".into(),
            format!("+{line}"),
            path,
        ];
        match ghostty_window(&args) {
            Ok(id) => {
                self.window = Some(id);
                Ok(())
            }
            // Without permission to script Ghostty, fall back to a plain new window.
            Err(_) => Command::new("open")
                .args(["-na", "Ghostty.app", "--args", "-e"])
                .args(&args)
                .status()
                .map_err(|e| format!("Can't start Ghostty: {e}"))
                .and_then(|s| if s.success() { Ok(()) } else { Err("Ghostty didn't start".into()) }),
        }
    }

    fn remote(&self, nvim: &Path, expr: &str) -> Result<String, String> {
        let out = Command::new(nvim)
            .arg("--server")
            .arg(&self.socket)
            .args(["--remote-expr", expr])
            .output()
            .map_err(|e| e.to_string())?;
        if out.status.success() {
            Ok(String::from_utf8_lossy(&out.stdout).into_owned())
        } else {
            Err(String::from_utf8_lossy(&out.stderr).into_owned())
        }
    }

    fn focus(&self) {
        let script = match &self.window {
            Some(id) => format!(
                "tell application \"Ghostty\"\nactivate\ntry\nactivate window (first window whose id is \"{}\")\nend try\nend tell",
                applescript(id)
            ),
            None => "tell application \"Ghostty\" to activate".into(),
        };
        let _ = osascript(&script);
    }
}

/// Opens a Ghostty window running `args` and returns the window's id.
fn ghostty_window(args: &[String]) -> Result<String, String> {
    let command = args.iter().map(|a| shell_quote(a)).collect::<Vec<_>>().join(" ");
    let script = format!(
        "tell application \"Ghostty\"\nset cfg to new surface configuration\nset command of cfg to \"{}\"\nset w to new window with configuration cfg\nactivate\nreturn id of w\nend tell",
        applescript(&command)
    );
    osascript(&script).map(|id| id.trim().to_string())
}

fn osascript(script: &str) -> Result<String, String> {
    let out = Command::new("osascript").args(["-e", script]).output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).into_owned())
    }
}

fn applescript(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"")
}

fn shell_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

/// Apps opened from Finder get a minimal PATH, so look in the usual places.
fn find_nvim() -> Option<PathBuf> {
    let home = dirs::home_dir().unwrap_or_default();
    ["/opt/homebrew/bin/nvim", "/usr/local/bin/nvim"]
        .into_iter()
        .map(PathBuf::from)
        .chain([home.join(".local/bin/nvim"), home.join("bin/nvim")])
        .find(|p| p.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quoting() {
        assert_eq!(shell_quote("/a b/it's.md"), r"'/a b/it'\''s.md'");
        assert_eq!(applescript(r#"say "hi" \ "#), r#"say \"hi\" \\ "#);
    }
}
