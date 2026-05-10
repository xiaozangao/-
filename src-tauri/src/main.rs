// Prevents additional console window on Windows in ALL builds
#![cfg_attr(windows, windows_subsystem = "windows")]

fn main() {
    trapezoid_solver_lib::run()
}
