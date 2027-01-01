fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
        "fs_probe", "fs_list", "fs_mkdir", "fs_read", "fs_create", "fs_replace", "fs_link", "fs_copy_new", "fs_rename", "fs_remove", "fs_size", "fs_sweep",
        "save_report",
    ])))
    .expect("tauri build");
}
