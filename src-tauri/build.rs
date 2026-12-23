fn main() {
    println!("cargo:rerun-if-changed=native.m");
    cc::Build::new()
        .file("native.m")
        .flag("-fobjc-arc")
        .compile("native");
    println!("cargo:rustc-link-lib=framework=AppKit");
    tauri_build::build()
}
