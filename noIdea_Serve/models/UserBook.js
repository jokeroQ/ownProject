const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');
module.exports = sequelize.define('UserBook', {
  user_id: { type: DataTypes.INTEGER, primaryKey: true, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE' },
  book_id: { type: DataTypes.STRING(100), primaryKey: true },
  item: { type: DataTypes.JSON, allowNull: false },
  read_status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'want' },
  progress: { type: DataTypes.JSON, allowNull: true },
}, { tableName: 'user_books', timestamps: true, createdAt: 'saved_at', updatedAt: 'updated_at' });
