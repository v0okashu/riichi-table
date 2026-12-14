# Development and build files

Keep development-only downloads, test databases, browser profiles, and build staging files in the ignored `.dev-tmp` directory on the workspace drive. Windows build scripts use `desktop/dev-temp.ps1` for this. Use a dedicated directory for each run and clean it up even when the build or test fails. Ensure child processes using the directory have exited first.

When starting a new version, clear abandoned temporary files created for this project. On Windows, check `%TEMP%` for clearly identified old project test or packaging files. Verify that the paths are within the intended temporary directory and belong to finished runs. Preserve real user data, release packages, project assets and unrelated system or app files.
