package services

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"family-tree/internal/config"
)

type BackupService struct {
	cfg *config.Config
	// migrations bring an older copy to the current schema.
	migrations string
	// busy: one dump or restore at a time.
	busy sync.Mutex
	// writes is held for reading by every request that changes the database.
	writes sync.RWMutex
}

const (
	backupTimeout = 5 * time.Minute
	writesTimeout = 10 * time.Second
)

type BackupInfo struct {
	Name      string `json:"name"`
	Size      int64  `json:"size"`
	CreatedAt string `json:"created_at"`
}

func NewBackupService(cfg *config.Config, migrations string) *BackupService {
	return &BackupService{cfg: cfg, migrations: migrations}
}

func (s *BackupService) CreateBackup() (*BackupInfo, error) {
	if !s.busy.TryLock() {
		return nil, ErrBackupBusy
	}
	defer s.busy.Unlock()
	return s.dump("backup")
}

// dump writes <prefix>_<time>.sql; the caller holds busy.
func (s *BackupService) dump(prefix string) (*BackupInfo, error) {
	// Dumps hold password hashes and private persons: owner-only access.
	// The dir is a host bind mount on a shared server, so tighten it even if
	// it already exists.
	if err := os.MkdirAll(s.cfg.BackupDir, 0700); err != nil {
		return nil, fmt.Errorf("failed to create backup directory: %w", err)
	}
	if err := os.Chmod(s.cfg.BackupDir, 0700); err != nil {
		return nil, fmt.Errorf("failed to restrict backup directory: %w", err)
	}

	timestamp := time.Now().Format("2006-01-02_15-04-05.000")
	filename := fmt.Sprintf("%s_%s.sql", prefix, timestamp)
	dest := filepath.Join(s.cfg.BackupDir, filename)

	// Pre-create with 0600: pg_dump -f truncates an existing file and keeps its mode.
	f, err := os.OpenFile(dest, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return nil, fmt.Errorf("failed to create backup file: %w", err)
	}
	f.Close()

	ctx, stop := context.WithTimeout(context.Background(), backupTimeout)
	defer stop()
	cmd := exec.CommandContext(ctx, "pg_dump",
		"-h", s.cfg.DBHost,
		"-p", s.cfg.DBPort,
		"-U", s.cfg.DBUser,
		"-d", s.cfg.DBName,
		"-f", dest,
	)
	cmd.Env = append(os.Environ(), fmt.Sprintf("PGPASSWORD=%s", s.cfg.DBPassword))

	if output, err := cmd.CombinedOutput(); err != nil {
		os.Remove(dest) // don't leave an empty/partial dump listed as a backup
		return nil, fmt.Errorf("pg_dump failed: %s, %w", string(output), err)
	}

	info, err := os.Stat(dest)
	if err != nil {
		return nil, err
	}

	return &BackupInfo{
		Name:      filename,
		Size:      info.Size(),
		CreatedAt: timestamp,
	}, nil
}

func (s *BackupService) ListBackups() ([]BackupInfo, error) {
	entries, err := os.ReadDir(s.cfg.BackupDir)
	if err != nil {
		if os.IsNotExist(err) {
			return []BackupInfo{}, nil
		}
		return nil, err
	}

	var backups []BackupInfo
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".sql") {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		backups = append(backups, BackupInfo{
			Name:      entry.Name(),
			Size:      info.Size(),
			CreatedAt: info.ModTime().Format("2006-01-02 15:04:05"),
		})
	}

	sort.Slice(backups, func(i, j int) bool {
		return backups[i].CreatedAt > backups[j].CreatedAt
	})

	return backups, nil
}
