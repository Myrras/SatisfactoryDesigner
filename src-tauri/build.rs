fn main() {
    println!("cargo:rerun-if-changed=../game");
    tauri_build::build()
}
