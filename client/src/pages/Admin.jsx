
import { useEffect, useState } from 'react';
import { Plus, Search, Pencil, Trash2, Users, ShieldCheck, UserRound, RefreshCw } from 'lucide-react';
import { api } from '../api/client.js';
import { useToast } from '../context/ToastContext.jsx';
import { useDocumentTitle } from '../hooks/index.js';
import {
  Button,
  Panel,
  PageHeader,
  Stat,
  PanelSkeleton,
  ErrorState,
  EmptyState,
  TextField,
  SelectField,
  Chip,
  Modal,
  ConfirmDialog,
  Pager,
} from '../components/ui/index.jsx';

const LIMIT = 20;

const EMPTY_FORM = {
  name: '',
  email: '',
  password: '',
  role: 'user',
  currency: 'INR',
  warningThreshold: 80,
  theme: 'system',
  browserNotifications: false,
};

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
}

export default function Admin() {
  useDocumentTitle('Admin Panel');

  const toast = useToast();

  const [users, setUsers] = useState([]);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: LIMIT,
    total: 0,
    totalPages: 1,
  });

  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const [deletingUser, setDeletingUser] = useState(null);
  const [deleting, setDeleting] = useState(false);

  // Debounce search input.
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
    }, 300);

    return () => clearTimeout(timer);
  }, [search]);

  // Fetch users from the backend.
  useEffect(() => {
    let alive = true;

    setLoading(true);
    setError(null);

    api.get('/admin/users', {
      page: pagination.page,
      limit: LIMIT,
      search: query,
    })
      .then((response) => {
        if (!alive) return;

        setUsers(response.data.users);
        setPagination(response.data.pagination);
      })
      .catch((err) => {
        if (!alive) return;
        setError(err);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [pagination.page, query, refreshKey]);

  // Reset pagination when search changes.
  useEffect(() => {
    setPagination((current) => (
      current.page === 1 ? current : { ...current, page: 1 }
    ));
  }, [query]);

  const refresh = () => setRefreshKey((value) => value + 1);

  const openAddModal = () => {
    setEditingUser(null);
    setForm({ ...EMPTY_FORM });
    setModalOpen(true);
  };

  const openEditModal = (user) => {
    setEditingUser(user);
    setForm({
      name: user.name || '',
      email: user.email || '',
      password: '',
      role: user.role || 'user',
      currency: user.currency || 'INR',
      warningThreshold: user.warningThreshold ?? 80,
      theme: user.theme || 'system',
      browserNotifications: Boolean(user.browserNotifications),
    });
    setModalOpen(true);
  };

  const closeModal = () => {
    if (saving) return;
    setModalOpen(false);
    setEditingUser(null);
    setForm({ ...EMPTY_FORM });
  };

  const updateField = (event) => {
    const { name, value, type, checked } = event.target;

    setForm((current) => ({
      ...current,
      [name]: type === 'checkbox'
        ? checked
        : type === 'number'
          ? Number(value)
          : value,
    }));
  };

  const saveUser = async (event) => {
    event.preventDefault();

    if (saving) return;

    setSaving(true);

    try {
      const payload = {
        name: form.name.trim(),
        email: form.email.trim(),
        role: form.role,
        currency: form.currency,
        warningThreshold: form.warningThreshold,
        theme: form.theme,
        browserNotifications: form.browserNotifications,
      };

      if (form.password) {
        payload.password = form.password;
      }

      if (editingUser) {
        await api.patch(`/admin/users/${editingUser.id}`, payload);
        toast.success('User updated successfully.');
      } else {
        if (!form.password) {
          toast.error('Password is required for a new user.');
          setSaving(false);
          return;
        }

        await api.post('/admin/users', payload);
        toast.success('User created successfully.');
      }

      setModalOpen(false);
      setEditingUser(null);
      setForm({ ...EMPTY_FORM });

      if (!editingUser) {
        setPagination((current) => ({ ...current, page: 1 }));
      }

      refresh();
    } catch (err) {
      toast.error(err.message || 'Could not save user.');
    } finally {
      setSaving(false);
    }
  };

  const deleteUser = async () => {
    if (!deletingUser || deleting) return;

    setDeleting(true);

    try {
      await api.del(`/admin/users/${deletingUser.id}`);

      toast.success('User and related data deleted successfully.');
      setDeletingUser(null);

      // Return to previous page if the current page becomes empty.
      if (users.length === 1 && pagination.page > 1) {
        setPagination((current) => ({
          ...current,
          page: current.page - 1,
        }));
      } else {
        refresh();
      }
    } catch (err) {
      toast.error(err.message || 'Could not delete user.');
    } finally {
      setDeleting(false);
    }
  };

  const adminCount = users.filter((user) => user.role === 'admin').length;
  const regularCount = users.filter((user) => user.role !== 'admin').length;

  const header = (
    <PageHeader
      title="Admin Panel"
      subtitle="Manage SpendIQ users, accounts and access permissions."
      actions={
        <>
          <Button
            variant="secondary"
            icon={RefreshCw}
            onClick={refresh}
            disabled={loading}
          >
            Refresh
          </Button>
          <Button icon={Plus} onClick={openAddModal}>
            Add user
          </Button>
        </>
      }
    />
  );

  if (loading && users.length === 0 && !error) {
    return (
      <>
        {header}
        <div className="stack">
          <PanelSkeleton rows={2} />
          <PanelSkeleton rows={6} />
        </div>
      </>
    );
  }

  return (
    <>
      {header}

      <div className="stack">
        <div className="kpis">
          <div>
            <Stat
              label="Total users"
              value={pagination.total}
              sub="Registered accounts"
            />
          </div>
          <div>
            <Stat
              label="Admins on this page"
              value={adminCount}
              sub="Privileged accounts"
            />
          </div>
          <div>
            <Stat
              label="Regular users on this page"
              value={regularCount}
              sub="Standard accounts"
            />
          </div>
          <div>
            <Stat
              label="Current page"
              value={`${pagination.page} / ${Math.max(1, pagination.totalPages)}`}
              sub="User directory"
            />
          </div>
        </div>

        <Panel
          title="Manage Users"
          subtitle="Create accounts, update user details and manage roles."
          actions={
            <span className="muted small">
              {pagination.total} total accounts
            </span>
          }
        >
          <div className="row row-wrap" style={{ padding: '0 16px 16px' }}>
            <div className="grow" style={{ minWidth: 220 }}>
              <div className="row">
                <Search size={17} color="var(--ink-3)" />
                <input
                  className="input"
                  type="search"
                  placeholder="Search by name or email..."
                  aria-label="Search users"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </div>
            </div>
            <Button
              variant="secondary"
              icon={Plus}
              onClick={openAddModal}
            >
              Add user
            </Button>
          </div>

          {error ? (
            <div style={{ padding: 16 }}>
              <ErrorState error={error} onRetry={refresh} />
            </div>
          ) : loading ? (
            <div style={{ padding: 16 }}>
              <PanelSkeleton rows={5} title={false} />
            </div>
          ) : users.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No users found"
              action={
                query ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setSearch('')}
                  >
                    Clear search
                  </Button>
                ) : (
                  <Button icon={Plus} onClick={openAddModal}>
                    Add first user
                  </Button>
                )
              }
            >
              {query
                ? 'Try a different name or email.'
                : 'There are no registered users yet.'}
            </EmptyState>
          ) : (
            <>
              <div className="table-wrap">
                <table className="table cards">
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Role</th>
                      <th data-hide-mobile>Joined</th>
                      <th className="right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((user) => (
                      <tr key={user.id}>
                        <td>
                          <div className="row">
                            <span className="avatar" aria-hidden="true">
                              {(user.name || '?').slice(0, 1).toUpperCase()}
                            </span>
                            <div className="grow" style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 600 }}>
                                {user.name}
                              </div>
                              <div className="muted small">
                                {user.email}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td>
                          {user.role === 'admin' ? (
                            <Chip tone="pos">
                              <ShieldCheck size={13} /> Admin
                            </Chip>
                          ) : (
                            <Chip>
                              <UserRound size={13} /> User
                            </Chip>
                          )}
                        </td>
                        <td data-hide-mobile className="muted small">
                          {formatDate(user.createdAt)}
                        </td>
                        <td className="right">
                          <div className="row" style={{ justifyContent: 'flex-end' }}>
                            <Button
                              variant="secondary"
                              size="sm"
                              icon={Pencil}
                              onClick={() => openEditModal(user)}
                              aria-label={`Edit ${user.name}`}
                            >
                              Edit
                            </Button>
                            <Button
                              variant="danger"
                              size="sm"
                              icon={Trash2}
                              onClick={() => setDeletingUser(user)}
                              aria-label={`Delete ${user.name}`}
                            >
                              Delete
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div style={{ padding: '0 16px 16px' }}>
                <Pager
                  page={pagination.page}
                  pages={Math.max(1, pagination.totalPages)}
                  onPage={(page) => setPagination((current) => ({
                    ...current,
                    page,
                  }))}
                  label={`Showing ${users.length} of ${pagination.total} users`}
                />
              </div>
            </>
          )}
        </Panel>
      </div>

      {modalOpen && (
        <Modal
          title={editingUser ? 'Update user' : 'Add new user'}
          onClose={closeModal}
          wide
          footer={
            <>
              <Button
                variant="secondary"
                onClick={closeModal}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                form="admin-user-form"
                loading={saving}
              >
                {editingUser ? 'Save changes' : 'Create user'}
              </Button>
            </>
          }
        >
          <form
            id="admin-user-form"
            className="stack"
            onSubmit={saveUser}
          >
            <div className="grid-2">
              <TextField
                label="Full name"
                name="name"
                value={form.name}
                onChange={updateField}
                placeholder="Enter full name"
                minLength={2}
                maxLength={60}
                required
              />
              <TextField
                label="Email address"
                name="email"
                type="email"
                value={form.email}
                onChange={updateField}
                placeholder="user@example.com"
                maxLength={254}
                required
              />
            </div>

            <TextField
              label={editingUser ? 'New password (optional)' : 'Password'}
              name="password"
              type="password"
              value={form.password}
              onChange={updateField}
              placeholder={editingUser ? 'Leave blank to keep current password' : 'At least 8 characters, one letter and one number'}
              minLength={8}
              maxLength={128}
              required={!editingUser}
              autoComplete="new-password"
            />

            <div className="grid-2">
              <SelectField
                label="Account role"
                name="role"
                value={form.role}
                onChange={updateField}
                options={[
                  { value: 'user', label: 'Regular user' },
                  { value: 'admin', label: 'Administrator' },
                ]}
              />
              <SelectField
                label="Currency"
                name="currency"
                value={form.currency}
                onChange={updateField}
                options={[
                  { value: 'INR', label: 'INR — Indian Rupee' },
                  { value: 'USD', label: 'USD — US Dollar' },
                  { value: 'EUR', label: 'EUR — Euro' },
                  { value: 'GBP', label: 'GBP — British Pound' },
                  { value: 'CAD', label: 'CAD — Canadian Dollar' },
                  { value: 'AUD', label: 'AUD — Australian Dollar' },
                ]}
              />
            </div>

            <div className="grid-2">
              <TextField
                label="Warning threshold (%)"
                name="warningThreshold"
                type="number"
                min={1}
                max={100}
                value={form.warningThreshold}
                onChange={updateField}
                required
              />
              <SelectField
                label="Theme"
                name="theme"
                value={form.theme}
                onChange={updateField}
                options={[
                  { value: 'system', label: 'System' },
                  { value: 'light', label: 'Light' },
                  { value: 'dark', label: 'Dark' },
                ]}
              />
            </div>

            <label className="row" style={{ gap: 10 }}>
              <input
                type="checkbox"
                name="browserNotifications"
                checked={form.browserNotifications}
                onChange={updateField}
              />
              <span className="small">
                Enable browser notifications
              </span>
            </label>

            {editingUser && (
              <p className="field-hint">
                Changing a user's role or password invalidates their existing
                sessions. Role changes take effect on their next authentication.
              </p>
            )}
          </form>
        </Modal>
      )}

      {deletingUser && (
        <ConfirmDialog
          title="Delete user?"
          message={`Permanently delete ${deletingUser.name} (${deletingUser.email})? This also deletes their transactions, budgets, receipts and uploaded files. This action cannot be undone.`}
          confirmLabel="Delete user"
          onConfirm={deleteUser}
          onCancel={() => !deleting && setDeletingUser(null)}
          busy={deleting}
        />
      )}
    </>
  );
}
