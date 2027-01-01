//go:build mage
// +build mage

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"

	"github.com/magefile/mage/mg"
)

// Default target to run when none is specified.
var Default = Run

// Build compiles the static site generator binary.
func Build() error {
	mg.Deps(InstallDeps)
	fmt.Println("Building...")
	cmd := exec.Command("go", "build", "-o", "MyApp", ".")
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	return cmd.Run()
}

// Install moves the built binary into /usr/bin.
func Install() error {
	mg.Deps(Build)
	fmt.Println("Installing...")
	return os.Rename("./MyApp", "/usr/bin/MyApp")
}

// Templ runs the templ code generator.
func Templ() error {
	fmt.Println("Running templ generator...")
	cmd := exec.Command("templ", "generate")
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	return cmd.Run()
}

// Wasm checks, tests, and compiles the Blood WebAssembly simulation kernel into public/assets/cluster.wasm.
func Wasm() error {
	bloodBin, err := exec.LookPath("blood")
	if err != nil {
		if os.Getenv("CI") != "" {
			return fmt.Errorf("blood toolchain not found in CI PATH: %w", err)
		}
		fmt.Println("Skipping WASM build (blood toolchain not found in PATH)...")
		return nil
	}

	outDir := filepath.Join("public", "assets")
	if err := os.MkdirAll(outDir, 0755); err != nil {
		return err
	}
	outFile, err := filepath.Abs(filepath.Join(outDir, "cluster.wasm"))
	if err != nil {
		return err
	}

	for _, args := range [][]string{
		{"check"},
		{"test"},
	} {
		fmt.Printf("Running blood %v...\n", args)
		cmd := exec.Command(bloodBin, args...)
		cmd.Dir = "wasm"
		cmd.Stdout = os.Stdout
		cmd.Stderr = os.Stderr
		if err := cmd.Run(); err != nil {
			return err
		}
	}

	fmt.Println("Compiling wasm/cluster.blood -> public/assets/cluster.wasm...")
	buildArgs := []string{"build", "cluster.main", "--release", "--target", "wasm32-unknown-unknown", "--emit", "cdylib", "-o", outFile}
	cmd := exec.Command(bloodBin, buildArgs...)
	cmd.Dir = "wasm"
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	if err := cmd.Run(); err != nil {
		// Fallback for toolchain revisions accepting --cdylib instead of --emit cdylib
		fmt.Println("Retrying blood build with --cdylib flag...")
		fallback := exec.Command(bloodBin, "build", "cluster.main", "--release", "--target", "wasm32-unknown-unknown", "--cdylib", "-o", outFile)
		fallback.Dir = "wasm"
		fallback.Stdout = os.Stdout
		fallback.Stderr = os.Stderr
		return fallback.Run()
	}
	return nil
}

// Run generates templates, compiles WASM (when blood is installed), and renders the static site.
func Run() error {
	mg.Deps(InstallDeps, Wasm)
	fmt.Println("Generating static site...")
	cmd := exec.Command("go", "run", "main.go")
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	return cmd.Run()
}

// InstallDeps generates templ Go files.
func InstallDeps() error {
	return Templ()
}

// Clean removes build artifacts.
func Clean() {
	fmt.Println("Cleaning...")
	_ = os.RemoveAll("MyApp")
}
