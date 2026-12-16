const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

module.exports = sequelize.define('UserSignature', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  user_id: {
    type: DataTypes.INTEGER,
    allowNull: false,
    references: { model: 'users', key: 'id' },
    onDelete: 'CASCADE',
  },
  name: { type: DataTypes.STRING(80), allowNull: false },
  image: { type: DataTypes.BLOB('medium'), allowNull: false },
}, {
  tableName: 'user_signatures',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: false,
  indexes: [{ fields: ['user_id', 'id'] }],
});
